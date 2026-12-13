import { z } from 'zod'
import { referenceNoteLines } from '../../../shared/references'
import type { Beat, Format, ObjectKind } from '../../../shared/types'
import { beatCharacterRange, canvasOf, formatName } from '../../../shared/style'
import { assetPlan } from '../../../shared/pictures'
import { normalizeBeat } from '../../lib/beats'
import { despace, mergeShortPieces, paintLines, plainText, splitCaptionLines, splitNarration } from '../../lib/captions'
import { AppError } from '../../lib/errors'
import type { ImageWayChoice, ReaderAnswer, StoryboardOptions } from '../index'

/**
 * Prompt, schema and post-checks shared by every real LLM provider (OpenRouter
 * API / external agent CLI). Both providers get the same instructions, so a
 * storyboard only differs by which model answered.
 */

const MOCK_VOICE = { provider: 'mock' as const, speed: 1 }

export function storyboardSystem(format?: Format): string {
  const { width, height } = canvasOf(format)
  return `You write Japanese ${formatName(format)} short videos (${width}×${height}). Convert the supplied script or specification into beats.
Copy narration verbatim including punctuation. Never paraphrase, summarize or add. Target about 3 seconds per beat (maximum 3.5). Split only long sentences at clause boundaries so concatenation restores the original.
Caption every word in colored phrases. Lines and wording are rebuilt from narration. Use white for context, yellow for key terms, red for strong criticism, allegations, amounts or numbers and orange only for the strongest hook word in the first beat.
Describe an image in query in one sentence with subject, location and framing. One image per script sentence. Only the first beat gets a query describing that entire sentence, not fragments. Leave query, way, en and ja empty for subsequent beats. Include the overall subject and exact names of people, products, ads and events. Show transitions from another angle on the same subject. Avoid unrelated props, charts, statistics, signs and documents. Show the actual setting instead and leave numbers to captions.
For nonempty queries choose way (video, web or generate).
Use video only where motion matters (cooking, demonstrations, experiments, moving landscapes, people, animals, vehicles, sports or commercials). Use web for specific real buildings, places, people, products or logos where illustration would misrepresent reality. Use generate for generic stills, mood, metaphors or diagrams and when uncertain.
Supply en even for generate: 1–3 English image keywords retaining defining colors, materials, shape, period and official names (white mug, Samsung Galaxy Z Fold, Apple Park, chicken sashimi, Tokyo Tower). Drop camera, lighting and decorative terms because searches require every word. For video supply ja: a natural Japanese YouTube search phrase, 3–6 words preferably within 15 characters, not the full description.
Return only JSON without explanation or fences.
{"beats":[{"narration":"...","caption":[{"text":"...","color":"white"}],"query":"...","way":"web","en":"...","ja":"..."}]}`
}

export const WAY_SYSTEM = `Choose media for each Japanese short video scene query in light of the overall topic. Use real photos for factual locations and illustration for metaphorical scenery.
Use video only where motion matters (cooking, demonstrations, experiments, moving landscapes, people, animals, vehicles, sports or commercials). Use web for specific real buildings, places, people, products or logos where illustration would misrepresent reality. Use generate for generic stills, mood, metaphors or diagrams and when uncertain.
Supply en even for generate: 1–3 English image keywords retaining defining colors, materials, shape, period and official names (white mug, Samsung Galaxy Z Fold, Apple Park, chicken sashimi, Tokyo Tower). Drop camera, lighting and decorative terms because searches require every word. For video supply ja: a natural Japanese YouTube search phrase, 3–6 words preferably within 15 characters, not the full description.
Include all supplied IDs and return only JSON without explanation or fences.
{"<id>":{"way":"generate","en":"..."},"<id>":{"way":"web","en":"..."},"<id>":{"way":"video","en":"...","ja":"..."}}`

export function wayPrompt(
  items: { id: string; query: string }[],
  options?: { theme?: string; facts?: number },
): string {
  const lines = items.map((i) => `${i.id}: ${i.query || '(no instructions)'}`).join('\n')
  const about = (options?.theme ?? '').trim().split('\n')[0].trim()
  const head = [
    about ? `Video topic: ${about}` : '',
    options?.facts
      ? `Sourced facts: ${options.facts} (real events, places or people).`
      : '',
  ]
    .filter(Boolean)
    .join('\n')
  return `${head ? `${head}\n\n` : ''}Choose media for each scene.\n\n---\n${lines}\n---`
}

/**
 * Reads the model's answer into a complete map: anything missing, unknown or
 * misspelled becomes `generate`, which always works.
 *
 * Two shapes are accepted, because models drift and old replies must not break
 * a run: the current `{"id":{"way":"web","en":"tokyo tower"}}` and the older
 * bare `{"id":"web"}`, which simply has no English keywords.
 */
export function parseWays(text: string, ids: string[]): Record<string, ImageWayChoice> {
  const raw = extractJson(text)
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const out: Record<string, ImageWayChoice> = {}
  for (const id of ids) {
    const value = obj[id]
    const [way, en, ja] =
      value && typeof value === 'object'
        ? [(value as Record<string, unknown>).way, (value as Record<string, unknown>).en, (value as Record<string, unknown>).ja]
        : [value, undefined, undefined]
    out[id] = {
      way: String(way ?? '').trim().toLowerCase() === 'video' ? 'video' : String(way ?? '').trim().toLowerCase() === 'web' ? 'web' : 'generate',
      en: typeof en === 'string' && en.trim() ? en.trim() : undefined,
      ja: typeof ja === 'string' && ja.trim() ? ja.trim() : undefined,
    }
  }
  return out
}

const CaptionLineSchema = z.object({
  text: z.string().min(1),
  color: z.enum(['white', 'yellow', 'red', 'orange']).catch('white'),
})

const BeatSchema = z.object({
  narration: z.string().min(1),
  caption: z.array(CaptionLineSchema).catch([]).default([]),
  query: z.string().catch('').default(''),
  citationId: z.string().min(1).optional(),
  way: z.enum(['generate', 'web', 'video', 'page']).optional().catch(undefined),
  en: z.string().optional().catch(undefined),
  ja: z.string().optional().catch(undefined),
})

export const ResponseSchema = z
  .object({ beats: z.array(z.unknown()) })
  .transform(({ beats }) => ({
    beats: beats.flatMap((raw) => {
      const parsed = BeatSchema.safeParse(raw)
      return parsed.success ? [parsed.data] : []
    }),
  }))
  .refine((v) => v.beats.length > 0, { message: 'no usable beat' })

export type ParsedBeat = z.infer<typeof BeatSchema>

/** The request that turns a script into beats. */
export function scriptPrompt(script: string, options?: Pick<StoryboardOptions, 'speed' | 'references'>): string {
  const range = beatCharacterRange(options?.speed)
  const refs = referenceNoteLines(options?.references ?? [])
  const reference = refs.length
    ? `\n\nPlanning references for style and colors:\n${refs.join('\n')}`
    : ''
  return `Target per scene: ${range.target} characters (maximum ${range.max} characters).${range.max} characters: split longer sentences only at natural boundaries. Each line is one sentence. Only its first beat gets a query. Use an empty string for subsequent beats. Split this script into beats.\n\n---\n${script}\n---${reference}`
}

/** Pulls the JSON object out of a reply, tolerating fences or stray prose. */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fenced ? fenced[1] : text
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start === -1 || end <= start) {
    throw new AppError('bad_reply', 'Could not split scenes. Try again.', 502)
  }
  return JSON.parse(body.slice(start, end + 1))
}

/** What the storyboard step knows besides the reply: the script it sent, and the voice's speed. */
export interface StoryboardFit {
  /** The script, one sentence per line — what the beats' narration must add up to. */
  script?: string
  speed?: number
}

/** One sentence of the script and the beats the model made of it. */
interface Unit {
  text: string
  beats: ParsedBeat[]
}

/**
 * Which sentence each beat of the reply belongs to. A beat whose words are in
 * no sentence (the model wrote a line the script does not have) belongs to
 * none and is dropped: it would be read aloud.
 */
function unitsOf(parsed: ParsedBeat[], script: string | undefined): Unit[] {
  const sentences = (script ?? '')
    .split('\n')
    .flatMap((line) => line.split(/(?<=[。！？!?])(?![」』）)])/u))
    .map((s) => s.trim())
    .filter(Boolean)
  if (sentences.length === 0) return parsed.map((b) => ({ text: b.narration.trim(), beats: [b] }))
  const units: Unit[] = sentences.map((text) => ({ text, beats: [] }))
  let at = 0
  for (const beat of parsed) {
    const needle = plainText(beat.narration)
    if (!needle) continue
    for (let j = at; j < units.length; j++) {
      const hay = plainText(units[j].text)
      if (hay.includes(needle) || needle.includes(hay)) {
        units[j].beats.push(beat)
        at = j
        break
      }
    }
  }
  return units
}

function cutLike(text: string, pieces: string[]): string[] {
  const bounds: number[] = []
  let sum = 0
  for (const p of pieces.slice(0, -1)) bounds.push((sum += [...plainText(p)].length))
  const chars = [...text]
  const out: string[] = []
  let start = 0
  let seen = 0
  for (let i = 0; i < chars.length && bounds.length > 0; i++) {
    if (plainText(chars[i])) seen++
    if (seen !== bounds[0]) continue
    let end = i + 1
    while (end < chars.length && !plainText(chars[end]) && !/[「『（(【]/u.test(chars[end])) end++
    out.push(chars.slice(start, end).join('').trim())
    start = end
    i = end - 1
    bounds.shift()
  }
  out.push(chars.slice(start).join('').trim())
  return out.filter(Boolean)
}

/**
 * Turns the model's reply into beats whose words and captions are decided here.
 *
 * - **The narration is the script.** The beats the model made of a sentence
 *   are kept only when together they say exactly that sentence; otherwise the
 *   sentence is taken as written (the model has been seen to add a sentence of
 *   its own after splitting one).
 * - **A beat is never too long.** One that holds more than `BEAT.maxSpeechSec`
 *   of speech, or whose caption would not fit 4 lines of 10 characters, is cut
 *   at a comma or a phrase boundary (`splitNarration`); a piece shorter than
 *   `BEAT.minSpeechSec` is joined to its neighbour when the two still fit.
 * - **The caption is the narration**, without its punctuation, laid out in
 *   lines by `splitCaptionLines`. What the model wrote as the caption is only
 *   read for its colours (`paintLines`) — a caption it shortened to fit can no
 *   longer reach the screen.
 * - The picture — the instruction, the way and the search words — stays on the
 *   first beat of the sentence; `spreadQueries` hands it to the rest.
 */
export function toBeats(parsed: ParsedBeat[], fit: StoryboardFit = {}): Beat[] {
  const size = beatCharacterRange(fit.speed, fit.script)
  const beats: Beat[] = []
  for (const unit of unitsOf(parsed, fit.script)) {
    const said = unit.beats.map((b) => b.narration.trim())
    const pieces = mergeShortPieces(
      (plainText(said.join('')) === plainText(unit.text) ? cutLike(unit.text, said) : [unit.text]).flatMap((p) =>
        splitNarration(p, size),
      ),
      size,
    )
    const hints = unit.beats.flatMap((b) => b.caption)
    const lead = unit.beats.find((b) => b.query.trim()) ?? unit.beats.find((b) => b.way || b.en || b.ja)
    let offset = 0
    pieces.forEach((narration, k) => {
      const caption = paintLines(splitCaptionLines(narration), unit.text, hints, offset).map((l) => ({
        ...l,
        color: l.color === 'orange' && beats.length > 0 ? ('yellow' as const) : l.color,
      }))
      offset += [...plainText(narration)].length
      beats.push(
        normalizeBeat(
          {
            kind: 'main',
            narration,
            caption,
            asset: {
              query: k === 0 ? (lead?.query ?? '').trim() : '',
              ...(k === 0 && lead ? assetPlan(lead) : {}),
              source: 'none',
              status: 'missing',
            },
          },
          MOCK_VOICE,
        ),
      )
    })
  }
  return beats
}

/* ------------------------------------------------------------ script text */

/** Leading decoration a model adds even when told not to: 「1.」「-」「・」 */
const LEADING_DECORATION = /^[\s　]*(?:[0-9０-９]+\s*[.)．。、:：]|[-*+>＞・･•‧―—]+)\s*/
/** A Markdown heading is not narration; the whole line goes. */
const HEADING = /^[\s　]*#{1,6}(?:[^#]|$)/

function stripDecoration(line: string): string {
  let out = line
  let prev = ''
  while (out !== prev) {
    prev = out
    out = out.replace(LEADING_DECORATION, '').trim()
  }
  return out
}

export function cleanScript(text: string): string {
  const fenced = text.match(/```(?:[a-zA-Z]*)?\s*([\s\S]*?)```/)
  const body = fenced ? fenced[1] : text
  const joined = despace(
    body
      .split('\n')
      .map((raw) => raw.replace(/\r/g, '').trim())
      .filter((line) => line.length > 0 && !HEADING.test(line))
      .map(stripDecoration)
      .join(''),
  )

  const out: string[] = []
  for (const piece of joined.split(/(?<=[。！？!?])(?![」』）)])/)) {
    const line = stripDecoration(piece.trim())
    if (!line) continue
    const stop = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(line) ? '。' : '.'
    out.push(/[.。！？!?」』）)]$/u.test(line) ? line : line + stop)
  }
  return out.join('\n')
}

export function editorialPrompt(input: { audience?: string; angle?: string; tone?: string }): string {
  return [["Audience", input.audience], ["Angle", input.angle], ["Tone", input.tone]].filter(([, v]) => v?.trim()).map(([k, v]) => `${k}: ${v}\n`).join('')
}

/* ------------------------------------------------------ the first reader */

/**
 * Someone who has never heard of the video, handed the narration and nothing
 * else — no theme, no brief, no memo. What they think it is about is the one
 * thing a writer who knows the theme cannot see in their own script.
 */
export const READER_SYSTEM = `You watched a short video without knowing its topic or intent. Read only the transcript. Do not fill gaps, rewrite or grade. State the apparent topic in one sentence or admit uncertainty. List only factual, typing, reference or continuity errors in fixes with one-based sentence number, what fails and why. Put impressions, unfamiliar terms, preferences or visually resolvable issues in unclear, one per line. Use empty arrays when appropriate. Return only JSON: {"topic":"...","fixes":[{"sentence":1,"what":"...","why":"..."}],"unclear":["..."]}`

export function readerPrompt(script: string): string {
  const lines = script.trim().split('\n')
  return `Read the narration. Use line numbers for sentence in fixes.\n\n---\n${lines.map((line, i) => `${i + 1}. ${line}`).join('\n')}\n---`
}

const ReaderSchema = z.object({
  topic: z.string().min(1),
  fixes: z
    .array(z.object({ sentence: z.number().int().positive(), what: z.string(), why: z.string() }))
    .catch([])
    .default([]),
  unclear: z.array(z.string()).catch([]).default([]),
})


export function parseReader(text: string): ReaderAnswer {
  let raw: unknown = null
  try {
    raw = extractJson(text)
  } catch {
    // Answered below, in words about this job rather than the storyboard's.
  }
  const parsed = ReaderSchema.safeParse(raw)
  if (!parsed.success) throw new AppError('bad_reply', 'Cannot read feedback. Try again.', 502)
  return {
    topic: parsed.data.topic.trim(),
    fixes: parsed.data.fixes
      .map((fix) => ({ sentence: fix.sentence, what: fix.what.trim(), why: fix.why.trim() }))
      .filter((fix) => fix.what),
    unclear: parsed.data.unclear.map((s) => s.trim()).filter(Boolean),
  }
}

const OBJECT_SYSTEM_2D = `Draw distinct recognizable flat icons with no letters or numbers. Use 1–6 layered filled SVG paths per design, later paths in front. Fit a 0–100 square with 5–10 margin, y increasing down. Use absolute M L H V C Q A Z only, closed paths up to 60 segments, fills instead of strokes. Vary shapes, not just colors. Return only JSON: {"candidates":[{"paths":[{"d":"M50 8L...Z","fill":"#D9A441"}]}]}`

const OBJECT_SYSTEM_3D = `Create distinct rotating low-poly objects. Use closed meshes with proportional coordinates, 8–16 sides for curves, up to 150 vertices and 250 faces per design. Use local zero-based triangle or quad indices per part. Winding is corrected automatically. Use one #RRGGBB color per part. Return only JSON: {"candidates":[{"parts":[{"color":"#D9A441","verts":[[0,1,0],[1,0,0],[0,0,1],[-1,0,0],[0,0,-1],[0,-1,0]],"faces":[[0,2,1],[0,3,2],[0,4,3],[0,1,4],[5,1,2],[5,2,3],[5,3,4],[5,4,1]]}]}]}`

export const objectSystem = (kind: ObjectKind): string => (kind === 'object2d' ? OBJECT_SYSTEM_2D : OBJECT_SYSTEM_3D)

export function objectPrompt(prompt: string, count: number): string {
  return `Create ${count} distinct designs for this description.\n\n---\n${prompt.trim()}\n---`
}

export function parseObjects(text: string): unknown[] {
  const raw = extractJson(text) as { candidates?: unknown } | null
  return Array.isArray(raw?.candidates) ? raw.candidates : []
}
