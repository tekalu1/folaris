import { checkLine, type PlannedSentence } from '../providers/llm/documents'
import { checkSceneChanges, conflict } from './scene-edit'
import type { Beat, BeatSpec, ScriptSentence } from '../../shared/types'
import { type Band, bandsFromCues, cuesFromBands, insertScene, relabel, removeScene } from '../../shared/bands'
import { assetPlan, spreadQueries } from '../../shared/pictures'
import { cleanRefIds, referenceNotes } from '../../shared/references'
import { voiceGainDb } from '../../shared/style'
import { editScenes } from '../../shared/scene-edit'
import { composeBeats, composeTimeline, normalizeBeatSpec } from '../artifacts/compose'
import { withRunning } from '../artifacts/running'
import { readArtifact, saveArtifact, updateSceneParts } from '../artifacts/store'
import { AppError, notFound } from '../lib/errors'
import { newRowId } from '../lib/ids'
import { withLlmPurpose } from '../lib/llm-log'
import { newBeatId, splitCaptionLines } from '../lib/beats'
import { getLlm } from '../providers/index'
import { type ToolResult, assertVoiceKnown, requireBrief } from './brief'
import { type ToolCtx, runTool } from './context'

function normalize(text: string): string {
  return text.replace(/[\s　。、！？!?]/g, '')
}

/**
 * Which sentence each beat came from.
 *
 * The storyboard step usually produces one beat per sentence, but a long
 * sentence is broken into several, so the match walks forward through the
 * sentences and only advances past one when the beats have said all of it. Losing
 * the link is not fatal — it costs the source number on that line, nothing
 * else — so an unmatched beat simply has none.
 */
export function linkBeatsToSentences(
  beats: { narration: string }[],
  sentences: ScriptSentence[],
): (ScriptSentence | undefined)[] {
  const out: (ScriptSentence | undefined)[] = []
  let at = 0
  // What the beats so far have said of `sentences[at]`. When they have said
  // all of it, the next beat starts the next sentence — a short last piece
  let said = ''
  for (const beat of beats) {
    const needle = normalize(beat.narration)
    let found = -1
    for (let j = at; j < sentences.length; j++) {
      const hay = normalize(sentences[j].text)
      if (hay.includes(needle) || needle.includes(hay)) {
        found = j
        break
      }
    }
    if (found === -1) {
      out.push(undefined)
      continue
    }
    out.push(sentences[found])
    said = found === at ? said + needle : needle
    at = found
    if (said.length >= normalize(sentences[found].text).length) {
      at = found + 1
      said = ''
    }
  }
  return out
}

function toSpec(beat: Beat, sentence: ScriptSentence | undefined): BeatSpec {
  return normalizeBeatSpec({
    id: beat.id,
    kind: beat.kind,
    narration: beat.narration,
    caption: beat.caption,
    asset: { query: beat.asset.query, ...assetPlan(beat.asset) },
    sentenceId: sentence?.id,
    factIds: sentence?.factIds ?? [],
    keys: beat.keys,
    transitionOut: beat.transitionOut,
    holdSec: beat.holdSec,
  })
}

export async function splitBeats(ctx: ToolCtx): Promise<ToolResult> {
  return runTool(ctx, 'split_beats', {}, 'Loading script', async (progress) => {
    const script = await readArtifact(ctx.projectId, 'script')
    if (!script || script.body.sentences.length === 0) {
      throw new AppError('empty_script', 'Create a script first.')
    }
    const current = await readArtifact(ctx.projectId, 'beats')
    if ((current?.body.beats.length ?? 0) > 0) {
      throw new AppError(
        'scenes_exist',
        'Scenes already exist. Edit individual rows.',
        409,
      )
    }
    const llm = getLlm()
    const brief = await requireBrief(ctx.projectId)
    const text = script.body.sentences.map((s) => s.text).join('\n')

    const research = await readArtifact(ctx.projectId, 'research')
    const evidence = research?.body.evidence
    if (evidence && script.inputs.research !== research.hash) throw new AppError('stale', 'The sources changed. Write a new script.')
    let specs: BeatSpec[]
    if (evidence) {
      specs = script.body.sentences.map(s => {
        checkLine(evidence, s)
        const shot = (s as PlannedSentence).shot
        const citationId = evidence.facts.find(f => f.id === s.factIds[0])?.sourceIds[0]
        const fallback = citationId ? { way: 'page' as const, citationId, query: citationId }
          : { way: 'generate' as const, query: 'Collection of volumes' }
        return normalizeBeatSpec({
          sentenceId: s.id, factIds: s.factIds, narration: s.text,
          direction: shot && shot.way !== 'page' ? shot.production : undefined,
          asset: shot ?? fallback,
          transitionOut: { type: 'cut', frames: 0 },
        })
      })
      const { pages, requests, inputTokens } = evidence.reading
      const last = specs.at(-1)!
      const summary = last.factIds?.length ? specs[0] : last
      summary.asset = { way: 'count', query: 'Reading summary' }
      const production = summary.direction
      summary.direction = 'Reading summary | ' + pages + ' pages | ' + requests + ' request | ' +
        (inputTokens === null ? 'Input tokens not reported' : inputTokens + ' input tokens') + (production ? ' | ' + production : '')
    } else {
      progress.state({ phase: 'waiting', label: 'Waiting for storyboard' })
      const beats = await withRunning(ctx.projectId, ['beats'], () =>
        withLlmPurpose('beats', () => llm.storyboard(text, ctx.signal, { speed: brief.voice.speed, format: brief.format, references: referenceNotes(brief.references) })),
      )
      if (beats.length === 0) {
        throw new AppError('no_beats', 'Could not create scenes. Add more text.')
      }

      const links = linkBeatsToSentences(beats, script.body.sentences)
      specs = spreadQueries(beats.map((b, i) => toSpec(b, links[i])))
    }
    progress.state({ phase: 'saving', label: 'Checking and saving scenes' })
    const envelope = await saveArtifact(ctx.projectId, {
      kind: 'beats',
      body: { beats: specs },
      producedBy: { tool: 'split_beats', ...(evidence ? {} : { model: llm.name }), chatId: ctx.chatId },
    })
    const summary = `${specs.length} scenes`
    return {
      result: {
        ok: true,
        kind: 'beats',
        version: envelope.version,
        summary,
        beats: specs.length,
      } as ToolResult,
      label: 'Scenes created',
      detail: summary,
      refs: [{ kind: 'beats' as const, version: envelope.version }],
      logged: {
        kind: 'beats' as const,
        from: current?.version,
        to: envelope.version,
        summary,
      },
    }
  })
}

/* ------------------------------------------------------------ small edits */

interface Edited {
  beats: BeatSpec[]
  label: string
  /** The scenes were added, removed or moved: how the bands of music follow. */
  bands?: (bands: Band[]) => Band[]
}

async function editBeats(
  ctx: ToolCtx,
  tool: string,
  input: unknown,
  startLabel: string,
  mutate: (beats: BeatSpec[]) => Edited | Promise<Edited>,
): Promise<ToolResult> {
  return runTool(ctx, tool, input, startLabel, async () => {
    const current = await readArtifact(ctx.projectId, 'beats')
    if (!current) throw notFound('This scene')
    const edited = await mutate(current.body.beats.map((b) => ({ ...b })))
    const { label } = edited
    const beats = spreadQueries(edited.beats, current.body.beats)
    if (beats.length === 0) throw new AppError('bad_input', 'Keep at least one scene.')

    const evidence = (await readArtifact(ctx.projectId, 'research'))?.body.evidence
    if (evidence) for (const b of beats) {
      const old = current.body.beats.find(row => row.id === b.id)
      if (old?.asset.way === 'page') b.asset = old.asset
      if (!b.sentenceId && old?.sentenceId) b.sentenceId = old.sentenceId
      if (!b.factIds?.length && old?.factIds?.length) b.factIds = old.factIds
      if (b.narration || b.caption.length || b.asset.way === 'page') {
        const caption = b.caption.map(c => c.text).join('')
        const creditCaption = !b.factIds?.length && caption.replace(/\s/g, '') === b.narration.replace(/\s/g, '')
        checkLine(evidence, {
          text: !caption || creditCaption ? b.narration : b.narration + ' ' + caption,
          factIds: b.factIds ?? [],
          shot: b.asset.way === 'page' ? { way: 'page', citationId: b.asset.citationId ?? '', query: b.asset.query } : undefined,
        })
      }
    }
    const before = current.body.beats
    const by = { tool, chatId: ctx.chatId }
    const live = new Set(beats.map(b => b.id))
    const removed = before.filter(b => !live.has(b.id)).map(b => b.id)
    const versions = await updateSceneParts(ctx.projectId, artifacts => {
      if (!artifacts.beats || artifacts.beats.version !== current.version) conflict()
      const { timeline } = composeTimeline(artifacts)
      checkSceneChanges(timeline, before, beats)
      const after = composeBeats({ ...artifacts, beats: { ...artifacts.beats, body: { beats } } })
      editScenes(timeline, composeBeats(artifacts), after, before, beats)

      const body = artifacts.assets?.body
      const items = { ...body?.items }
      let bgm = body?.bgm
      if (edited.bands && bgm) {
        const ids = beats.map(b => b.id)
        bgm = cuesFromBands(ids, relabel(ids, edited.bands(bandsFromCues(before.map(b => b.id), bgm))))
      }
      if (bgm) bgm = { ...bgm }
      for (const id of removed) {
        delete items[id]
        if (bgm) delete bgm[id]
      }
      const audio = artifacts.audio
      const voices = { ...audio?.body.items }
      for (const id of removed) delete voices[id]
      return [
        { kind: 'beats', producedBy: by, body: { beats }, rawInputs: current.inputs },
        { kind: 'assets', producedBy: by, body: { ...body, items, timeline, ...(bgm ? { bgm } : {}) }, rawInputs: artifacts.assets?.inputs },
        ...(audio && removed.length ? [{ kind: 'audio' as const, producedBy: by, body: { items: voices }, rawInputs: audio.inputs }] : []),
      ]
    })
    const version = versions.beats!
    const summary = `${beats.length} scenes`
    return {
      result: {
        ok: true,
        kind: 'beats',
        version,
        summary,
        beats: beats.length,
      } as ToolResult,
      label,
      refs: [{ kind: 'beats' as const, version }],
      logged: {
        kind: 'beats' as const,
        from: current.version,
        to: version,
        summary,
      },
    }
  })
}

function indexOf(beats: BeatSpec[], beatId: string): number {
  const at = beats.findIndex((b) => b.id === beatId)
  if (at === -1) throw notFound('This scene')
  return at
}

function human(at: number): number {
  return at + 1
}

export interface UpdateBeatInput {
  beatId: string
  caption?: { text: string; color?: 'white' | 'yellow' | 'red' | 'orange' }[]
  narration?: string
  query?: string
  holdSec?: number | null
  voiceId?: string
  voiceGainDb?: number
  direction?: string
  refIds?: string[]
}

function requireHoldForSilent(spec: BeatSpec): void {
  if (spec.kind === 'main' && !spec.narration && spec.holdSec === undefined) {
    throw new AppError('bad_input', 'Set holdSec for scenes without narration.')
  }
}

export async function updateBeat(ctx: ToolCtx, input: UpdateBeatInput): Promise<ToolResult> {
  if (input.voiceId) await assertVoiceKnown(input.voiceId)
  return editBeats(ctx, 'update_beat', input, 'Updating scene…', (beats) => {
    const at = indexOf(beats, input.beatId)
    const beat = beats[at]
    if (typeof input.narration === 'string') {
      beat.narration = input.narration.trim()
      // A caption the caller did not touch has to follow the words that
      // changed, or the screen would keep showing the old sentence.
      if (!input.caption) {
        beat.caption = splitCaptionLines(beat.narration).map((text) => ({
          text,
          color: 'white' as const,
        }))
      }
    }
    if (input.caption) {
      beat.caption = input.caption
        .filter((l) => l.text.trim())
        .map((l) => ({ text: l.text, color: l.color ?? 'white' }))
    }
    if (typeof input.query === 'string') beat.asset = { query: input.query.trim(), ...(beat.asset.refIds ? { refIds: beat.asset.refIds } : {}) }
    if (input.refIds) {
      const { refIds: _old, ...rest } = beat.asset
      const refIds = cleanRefIds(input.refIds)
      beat.asset = refIds ? { ...rest, refIds } : rest
    }
    if (input.holdSec === null || input.holdSec === 0) delete beat.holdSec
    else if (typeof input.holdSec === 'number') beat.holdSec = input.holdSec
    if (input.voiceId !== undefined) {
      if (input.voiceId) beat.voiceId = input.voiceId
      else delete beat.voiceId
    }
    if (input.voiceGainDb !== undefined) {
      const gain = voiceGainDb(input.voiceGainDb)
      if (gain === 0) delete beat.voiceGainDb
      else beat.voiceGainDb = gain
    }
    if (typeof input.direction === 'string') {
      const direction = input.direction.trim()
      if (direction) beat.direction = direction
      else delete beat.direction
    }
    beats[at] = normalizeBeatSpec(beat)
    requireHoldForSilent(beats[at])
    return { beats, label: `Scene ${human(at)} updated` }
  })
}

export async function reorderBeats(
  ctx: ToolCtx,
  input: { beatIds: string[] },
): Promise<ToolResult> {
  return editBeats(ctx, 'reorder_beats', input, 'Reordering scenes…', (beats) => {
    const byId = new Map(beats.map((b) => [b.id, b]))
    const ordered: BeatSpec[] = []
    for (const id of input.beatIds) {
      const beat = byId.get(id)
      if (!beat) throw notFound('This scene')
      byId.delete(id)
      ordered.push(beat)
    }
    // Anything the caller forgot keeps its place at the end rather than
    // disappearing: reordering is not a way to delete a scene by omission.
    // The bands stay where they are; only the scenes under them change.
    return { beats: [...ordered, ...byId.values()], label: 'Scenes reordered', bands: (bands) => bands }
  })
}

export async function removeBeat(ctx: ToolCtx, input: { beatId: string }): Promise<ToolResult> {
  return editBeats(ctx, 'remove_beat', input, 'Deleting scene…', (beats) => {
    const at = indexOf(beats, input.beatId)
    beats.splice(at, 1)
    return { beats, label: `Scene ${human(at)} deleted`, bands: (bands) => removeScene(bands, at) }
  })
}

export interface InsertBeatInput {
  narration: string
  afterBeatId?: string
  atStart?: boolean
  query?: string
  holdSec?: number
}

export async function insertBeat(ctx: ToolCtx, input: InsertBeatInput): Promise<ToolResult> {
  return editBeats(ctx, 'insert_beat', input, 'Adding scene…', (beats) => {
    const narration = input.narration.trim()
    const spec = normalizeBeatSpec({
      kind: 'main',
      narration,
      asset: { query: input.query?.trim() || narration },
      holdSec: input.holdSec,
    })
    requireHoldForSilent(spec)
    if (input.atStart && input.afterBeatId) throw new AppError('bad_input', 'Specify one insertion point.')
    const at = input.atStart ? 0 : input.afterBeatId ? indexOf(beats, input.afterBeatId) + 1 : beats.length
    beats.splice(at, 0, spec)
    return { beats, label: `Scene ${human(at)} added`, bands: (bands) => insertScene(bands, at) }
  })
}

export async function setBeats(
  ctx: ToolCtx,
  input: { beats: Partial<BeatSpec>[] },
  options: { tool?: string } = {},
): Promise<ToolResult> {
  const tool = options.tool ?? 'set_beats'
  return editBeats(ctx, tool, input, 'Saving scenes…', async (current) => {
    // A scene may only name a sentence and facts that still exist: the panel
    // sends back what it was given, and the script may have moved since.
    const script = await readArtifact(ctx.projectId, 'script')
    const research = await readArtifact(ctx.projectId, 'research')
    const sentences = new Set((script?.body.sentences ?? []).map((s) => s.id))
    const facts = new Set((research?.body.evidence?.facts ?? research?.body.facts ?? []).map((f) => f.id))

    const known = new Set(current.map((b) => b.id))
    const taken = new Set(known)
    const renamed = new Map<string, string>()
    const seen = new Set<string>()

    const beats = input.beats.map((raw) => {
      const id =
        raw.id && known.has(raw.id) && !seen.has(raw.id)
          ? raw.id
          : newRowId(raw.id, taken, () => newBeatId(), renamed)
      seen.add(id)
      const spec = normalizeBeatSpec({ ...raw, id })
      requireHoldForSilent(spec)
      return {
        ...spec,
        sentenceId:
          spec.sentenceId && sentences.has(spec.sentenceId) ? spec.sentenceId : undefined,
        factIds: [...new Set(spec.factIds ?? [])].filter((id) => facts.has(id)),
      }
    })
    return { beats, label: 'Scenes saved' }
  })
}
