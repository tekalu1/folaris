import { updateSceneAssets } from './scene-edit'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { AssetItem, AssetsBody, BeatSpec, DocumentEvidence, Format, ImagePick, MediaCandidate } from '../../shared/types'
import { type PictureGroup, assetPlan, groupByBeatId, pictureGroups, pictureQuery } from '../../shared/pictures'
import { type ReferenceNote, attachedNotes, referencesKey } from '../../shared/references'
import { estimateDurationSec } from '../../shared/style'
import { withRunning } from '../artifacts/running'
import { mainBeats } from '../artifacts/remake'
import { assetTargets } from '../artifacts/status'
import { readArtifact, readArtifacts } from '../artifacts/store'
import { AppError, notFound, stopIfCancelled, userMessageOf } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { adaptiveLimit, mapLimit } from '../lib/pool'
import { onRateLimited } from '../lib/retry'
import { checkActivity } from '../lib/activity'
import { recordLlm, withLlmPurpose } from '../lib/llm-log'
import { cropFileToFormat, croppedSize } from '../lib/crop'
import { imageSize, sniffImageExt } from '../lib/sniff'
import { type ImageRequest, type ImageWay, type ImageWayChoice, getBrowse, getImage, getLlm } from '../providers/index'
import { imagePrompt } from '../providers/image/prompt'
import { type CitedPage, citedPage, drawCitedPage, pageRenderer } from '../providers/image/page'
import { drawCountPicture } from '../providers/image/count'
import { type ToolResult, formatOf } from './brief'
import { type ToolCtx, type ToolProgress, fileUrl, runTool } from './context'
import { searchMedia, importCandidate, candidateFor } from '../providers/media'
import { WEAK_SCORE, offThemeWord, rankGeneral, rankVideos, shortJapanese, usableShape } from '../providers/general-images'
import { sourceUrls } from '../providers/page-images'
import { updateBeat } from './beats'
import { ensureDir } from '../lib/ensure-dir'

function intEnv(name: string, fallback: number): number {
  const raw = Number(process.env[name])
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : fallback
}

const imageConcurrency = (): number => intEnv('AUTO_IMAGE_CONCURRENCY', 8)

function clipSeconds(seconds?: number): number {
  if (!seconds || !Number.isFinite(seconds)) return 8
  return Math.max(3, Math.min(20, Math.ceil(seconds + 1)))
}

function generalSearchAllowed(): boolean {
  const raw = (process.env.IMAGE_WEB_FALLBACK ?? '').trim().toLowerCase()
  return ['1', 'true', 'on', 'yes'].includes(raw)
}

class WeakMatchError extends AppError {
  constructor(readonly pick: ImagePick) {
    super('weak_match', 'No images match the scene subject.')
  }
}

class NoMediaError extends AppError {
  constructor(readonly lines: string[], readonly pick?: ImagePick) {
    super('no_media', lines.join(' / ') || 'No relevant media found.', 502)
  }
}

const WAY_LABEL: Record<ImageWay, string> = {
  page: 'Source page',
  count: 'Reading summary',
  video: 'Real footage',
  web: 'Web media',
  generate: 'AI-generated',
}

function weakLine(err: WeakMatchError): string {
  const { score, amongst, title } = err.pick
  return `Match score ${score} (${amongst} results. Best match “${title}”)`
}

function missedLine(way: ImageWay, err: unknown): string {
  if (err instanceof WeakMatchError) return `${WAY_LABEL[way]}: ${weakLine(err)}`
  return `${WAY_LABEL[way]}: ${userMessageOf(err)}`
}

function pickOf(err: unknown): ImagePick | undefined {
  if (err instanceof WeakMatchError) return err.pick
  if (err instanceof NoMediaError) return err.pick
  return undefined
}

interface BeatContext {
  id: string
  query: string
  narration?: string
  theme?: string
  look?: string
  references?: ReferenceNote[]
  seconds?: number
}

/**
 * Writes one picture and records it.
 *
 * The file is saved under a random name and then renamed to its real
 * extension: a provider asked for a `.png` will hand back a JPEG often enough
 * that serving it with the wrong Content-Type is a real bug, and sniffing the
 * first twelve bytes is cheaper than trusting anyone.
 */
async function produce(
  projectId: string,
  beat: BeatContext,
  way: ImageWay,
  opts: { en?: string; ja?: string; missed?: string; signal?: AbortSignal; onRateLimit?: () => void } = {},
): Promise<AssetItem> {
  const { en, ja, missed: alreadyMissed, signal, onRateLimit } = opts
  const format = await formatOf(projectId)
  const query = beat.query
  let rel = `assets/${beat.id}-${crypto.randomBytes(3).toString('hex')}.png`
  const abs = projectFile(projectId, rel)
  await ensureDir(path.dirname(abs))

  const fromGeneralSearch = async (kind: 'image' | 'video', missed?: string): Promise<AssetItem> => {
    const short =
      kind === 'video' ? (ja ?? '').trim() || shortJapanese(query) : (en ?? '').trim()
    const terms = short ? [short] : [query].filter(Boolean)
    const reasons: string[] = missed ? [missed] : []
    let weakest: ImagePick | undefined
    const note = (err: unknown): void => {
      if (err instanceof WeakMatchError) weakest = err.pick
      const line = err instanceof WeakMatchError ? weakLine(err) : userMessageOf(err)
      if (line && !reasons.includes(line)) reasons.push(line)
    }
    for (const [index, term] of terms.entries()) {
      const candidates = await searchMedia(projectId, term, kind, signal).catch((err) => {
        stopIfCancelled(signal); note(err); return []
      })
      const ranked = kind === 'video' ? rankVideos(candidates, term) : rankGeneral(candidates, term)
      for (const { item: candidate, score, rank } of ranked.slice(0, 6)) {
        const off = kind === 'image'
          ? offThemeWord(`${candidate.title} ${candidate.sourceUrl}`, [beat.theme, query].filter(Boolean).join(' '))
          : undefined
        if (off) {
          note(new AppError('weak_match', `Title does not match topic (${off}): ${candidate.title}`))
          continue
        }
        if (score < WEAK_SCORE) {
          note(new WeakMatchError({ searched: term, step: index + 1, rank, score: Number(score.toFixed(3)), amongst: candidates.length, from: kind === 'video' ? 'youtube' : 'bing', title: candidate.title, ...(missed ? { missed } : {}) }))
          break
        }
        try {
          const file = await importCandidate(candidate, abs.replace(/\.png$/, ''), clipSeconds(beat.seconds), 0, signal, format)
          if (candidate.kind === 'video') {

          } else {
            const size = imageSize(await fs.readFile(file))
            const kept = size ? croppedSize(size.width, size.height, format) : undefined
            if (!size || !kept || Math.max(kept.width, kept.height) < 1000 || !usableShape(size.width, size.height)) {
              await fs.rm(file, { force: true })
              note(new AppError('image_too_small', 'No images fit the size and shape requirements.'))
              continue
            }
            await cropFileToFormat(file, format)
          }
          return {
            file: path.relative(projectFile(projectId, '.'), file).replace(/\\/g, '/'),
            source: 'web',
            credit: `Terms unverified / ${candidate.title} / ${candidate.sourceUrl}`,
            unverified: true,
            sourceUrl: candidate.sourceUrl,
            mediaType: candidate.kind === 'video' ? 'video' : 'image',
            status: 'ready',
            queryUsed: query,
            pick: { searched: term, step: index + 1, rank, score: Number(score.toFixed(3)), amongst: candidates.length, from: kind === 'video' ? 'youtube' : 'bing', title: candidate.title, ...(missed ? { missed } : {}) },
          }
        } catch (err) { stopIfCancelled(signal); note(err) }
      }
    }
    throw new NoMediaError(reasons, weakest)
  }

  if (way === 'video') return fromGeneralSearch('video', alreadyMissed)

  let credit: string
  let source: AssetItem['source']
  let extra: Partial<AssetItem> = {}
  let drawn: { prompt: string; model: string; startedAt: number } | undefined
  if (way === 'web') {
    let found: { credit: string; pick?: ImagePick }
    try {
      found = await getBrowse().fetchImage(query, abs, { en, ja, format, theme: beat.theme })
    } catch (err) {
      stopIfCancelled(signal)
      if (!generalSearchAllowed()) throw err
      return fromGeneralSearch('image', [alreadyMissed, `No licensed media available: ${userMessageOf(err)}`].filter(Boolean).join(' / '))
    }
    await cropFileToFormat(abs, format)
    credit = found.credit
    source = 'web'
    extra = { pick: found.pick && alreadyMissed ? { ...found.pick, missed: alreadyMissed } : found.pick }
  } else {
    const attached = beat.references ?? []
    const req: ImageRequest = { query, theme: beat.theme, narration: beat.narration, look: beat.look, format, ...(attached.length ? { references: attached } : {}) }
    // Built here as well as inside the provider so that a call that never
    // comes back still leaves the question behind. `imagePrompt` is pure, so
    // the two cannot disagree.
    const prompt = imagePrompt(req)
    const startedAt = Date.now()
    try {
      const { model } = await onRateLimited(onRateLimit ?? (() => undefined), () => getImage().generate(req, abs))
      drawn = { prompt, model, startedAt }
    } catch (err) {
      await recordLlm({ purpose: 'image', provider: getImage().name, model: getImage().name, system: '', user: prompt, error: err, startedAt })
      throw err
    }
    credit = 'AI-generated'
    source = 'generated'
    extra = { promptUsed: prompt, lookUsed: (beat.look ?? '').trim(), ...(attached.length ? { refsUsed: referencesKey(attached) } : {}), ...(alreadyMissed ? { pick: { from: 'generated', missed: alreadyMissed } } : {}) }
  }

  const head = await fs.open(abs, 'r')
  const probe = Buffer.alloc(12)
  await head.read(probe, 0, 12, 0)
  await head.close()
  const realExt = sniffImageExt(probe)
  if (realExt && realExt !== '.png') {
    const renamed = rel.replace(/\.png$/, realExt)
    await fs.rename(abs, projectFile(projectId, renamed))
    rel = renamed
  }

  // Named after the file it produced, so `llm.jsonl` and `assets.json` can be
  // read side by side.
  if (drawn) {
    await recordLlm({ purpose: 'image', provider: getImage().name, model: drawn.model, system: '', user: drawn.prompt, reply: rel, startedAt: drawn.startedAt })
  }

  return { file: rel, source, credit, status: 'ready', queryUsed: query, ...extra }
}

/**
 * Merges one picture into assets.json for every scene that shows it, one save
 * per picture.
 *
 * Saving after every picture rather than once at the end is deliberate: a run
 * that dies at picture 12 of 17 leaves twelve pictures that never have to be
 * paid for again, and the panel fills in as they land. All of a sentence's
 * scenes are written in the *same* save, so a run that dies between them can
 * never leave half a sentence pointing at a file that was just deleted.
 *
 * A replaced picture's file is not deleted here: the cleanup in
 * server/history/purge.ts removes a file only when no version of the project
 * points at it any more, so an older version can still show it.
 */
async function record(
  projectId: string,
  beatIds: string[],
  item: AssetItem,
  chatId?: string,
  tool = 'generate_image',
  // `null`, not `undefined`: an uploaded picture was made by a person, and a
  // default parameter cannot tell 「no model」 from 「not stated」.
  model: string | null = getImage().name,
): Promise<number> {
  const envelope = await updateSceneAssets(
    projectId,
    { tool, model: model ?? undefined, chatId },
    (current) => {
      const items = { ...(current?.items ?? {}) }
      for (const id of beatIds) items[id] = item
      const body: AssetsBody = { ...current, items }
      return body
    },
  )
  return envelope.version
}

async function decideWays(
  projectId: string,
  beats: { id: string; query: string }[],
  canBrowse: boolean,
  signal?: AbortSignal,
  about: { theme?: string; facts?: number } = {},
): Promise<Map<string, ImageWayChoice>> {
  const ways = new Map<string, ImageWayChoice>(beats.map((b) => [b.id, { way: 'generate' }]))
  const llm = getLlm()
  if (!canBrowse || !llm.imageWays) return ways
  try {
    const picked = await withLlmPurpose('image_plan', () =>
      llm.imageWays!(beats, signal, about),
    )
    for (const beat of beats) {
      const choice = picked[beat.id]
      if (choice) ways.set(beat.id, choice)
    }
  } catch (err) {
    stopIfCancelled(signal)
    // eslint-disable-next-line no-console
    console.error('[generate_image] Media selection failed', err)
  }
  return ways
}

export interface GenerateImageInput {
  beatIds?: string[]
  /** Rewrites the beats' picture instruction first, then draws it. */
  prompt?: string
  way?: 'auto' | 'generate' | 'web'
}

async function requireBeats(projectId: string): Promise<BeatSpec[]> {
  const beats = await readArtifact(projectId, 'beats')
  if (!beats || beats.body.beats.length === 0) throw notFound('This scene')
  return beats.body.beats
}

export async function generateImage(
  ctx: ToolCtx,
  input: GenerateImageInput,
): Promise<ToolResult> {
  return imagesTool(ctx, input, 'generate_image')
}

function nothingToDraw(beats: BeatSpec[], input: GenerateImageInput): string {
  if (input.beatIds && input.beatIds.length > 0) return 'Selected scenes not found'
  const pictures = pictureGroups(beats).length
  if (pictures === 0) return 'No scenes need images'
  return pictures === 1 ? '1 image up to date' : `${pictures} images up to date`
}

async function imagesTool(
  ctx: ToolCtx,
  input: GenerateImageInput,
  tool: string,
): Promise<ToolResult> {
  // Nothing is drawn for an account that has used up its month; said before
  // the run starts rather than once per scene. Looking on the Web costs
  // nothing and stays open.
  return runTool(ctx, tool, input, 'Creating images…', async (progress) => {
    // A prompt is an instruction, not a one-off: it belongs on the beat, so
    // the picture and the scene it illustrates cannot drift apart.
    if (input.prompt?.trim() && input.beatIds?.length) {
      for (const beatId of input.beatIds) {
        await updateBeat({ ...ctx, chatId: undefined }, { beatId, query: input.prompt.trim() })
      }
    }

    const beats = await requireBeats(ctx.projectId)
    const artifacts = await readArtifacts(ctx.projectId)
    const assets = artifacts.assets
    const targets = assetTargets(artifacts, input)
    // A `page` picture is the cited page itself, never a drawn or found one. Without the page renderer
    // or the verified quote it names, nothing else may stand in for it.
    const groups = groupByBeatId(pictureGroups(mainBeats(artifacts, 'visual')))
    const evidence = artifacts.research?.body.evidence
    const pages = targets.flatMap((beat) => {
      const plan = groups.get(beat.id)?.plan ?? assetPlan(beat.asset)
      return plan.way === 'page' ? [{ beat, cited: citedPage(evidence, plan.citationId) }] : []
    })
    if (pages.some(p => !p.cited) || (pages.length && !pageRenderer())) {
      throw new AppError('page_required', 'Prepare the verified source page before generating images.')
    }
    // The "1 request" scene counts the verified reading; nothing else may stand in for it either.
    const counts = targets.filter(beat => !pages.some(p => p.beat === beat) && (groups.get(beat.id)?.plan ?? beat.asset).way === 'count')
    if (counts.length && !evidence) {
      throw new AppError('reading_required', 'Read the documents before making the "1 request" scene.')
    }

    if (targets.length === 0) {
      const label = nothingToDraw(beats, input)
      return {
        result: { ok: true, kind: 'assets', version: assets?.version ?? 0, summary: label },
        label,
      }
    }

    const rest = targets.filter(beat => !pages.some(p => p.beat === beat) && !counts.includes(beat))
    const result = await withRunning(ctx.projectId, ['assets'], async () => {
      const paged = await runPages(ctx, pages.map(p => ({ beat: p.beat, cited: p.cited! })), groups, tool)
      const counted = await runCounts(ctx, counts, evidence!, groups, artifacts.brief?.body.format, tool)
      const made = { done: paged.done + counted.done, failed: paged.failed + counted.failed, version: Math.max(paged.version, counted.version) }
      if (!rest.length) return made
      const drawn = await runImages(ctx, rest, mainBeats(artifacts, 'visual'), input.way ?? 'auto', progress)
      return { done: made.done + drawn.done, failed: made.failed + drawn.failed, version: Math.max(made.version, drawn.version) }
    })
    const total = targets.length
    progress.state({ count: { done: result.done, total, failed: result.failed } })
    const scene =
      total === 1 ? ` (scene ${beats.findIndex((b) => b.id === targets[0].id) + 1})` : ''
    return {
      result: {
        ok: true,
        kind: 'assets',
        version: result.version,
        summary: `${result.done}/${total} images`,
        done: result.done,
        failed: result.failed,
      } as ToolResult,
      label:
        result.failed === 0
          ? `Images ready${scene}`
          : `${result.done}/${total} images ready. Retry the failed scenes individually.`,
      detail: result.failed === 0 ? `${result.done} image${result.done === 1 ? '' : 's'}` : undefined,
      refs: [{ kind: 'assets' as const, version: result.version }],
      logged: { kind: 'assets' as const, to: result.version, summary: `${result.done}/${total}` },
    }
  })
}

/**
 * The `page` pictures: each cited page drawn from the uploaded PDF, with its quoted lines marked
 * (`server/providers/image/page.ts`). One at a time — there are a few per video, and each reads a PDF.
 * A page that fails is saved as failed on its scenes, like any other picture.
 */
async function runPages(
  ctx: ToolCtx,
  pages: { beat: BeatSpec; cited: CitedPage }[],
  groups: Map<string, PictureGroup>,
  tool: string,
): Promise<{ done: number; failed: number; version: number }> {
  let version = (await readArtifact(ctx.projectId, 'assets'))?.version ?? 0
  let done = 0
  let failed = 0
  for (const { beat, cited } of pages) {
    stopIfCancelled(ctx.signal)
    const group = groups.get(beat.id)
    const ids = (group?.beats ?? [beat]).map(b => b.id)
    const query = group ? pictureQuery(group) : beat.asset.query
    const citationId = cited.citation.id
    let item: AssetItem
    try {
      const page = await drawCitedPage(ctx.projectId, cited, `page-${beat.id}-${crypto.randomBytes(3).toString('hex')}`)
      const drawn = { citationId, file: page.file, source: 'page' as const, mediaType: 'image' as const, status: 'ready' as const, queryUsed: query, credit: page.tag, page }
      item = drawn
      done += 1
    } catch (err) {
      stopIfCancelled(ctx.signal)
      // eslint-disable-next-line no-console
      console.error('[generate_image] Source page unavailable', err)
      item = { citationId, file: '', source: 'none', status: 'error', error: userMessageOf(err), queryUsed: query }
      failed += 1
    }
    version = await record(ctx.projectId, ids, item, ctx.chatId, tool, null)
  }
  return { done, failed, version }
}

/**
 * The "1 request" pictures: the scene's last frame for the verified reading
 * (`server/providers/image/count.ts`). The scene itself is drawn live from `count`.
 */
async function runCounts(
  ctx: ToolCtx,
  counts: BeatSpec[],
  evidence: DocumentEvidence,
  groups: Map<string, PictureGroup>,
  format: Format | null | undefined,
  tool: string,
): Promise<{ done: number; failed: number; version: number }> {
  if (!counts.length) return { done: 0, failed: 0, version: 0 }
  let version = (await readArtifact(ctx.projectId, 'assets'))?.version ?? 0
  let done = 0
  let failed = 0
  for (const beat of counts) {
    stopIfCancelled(ctx.signal)
    const group = groups.get(beat.id)
    const ids = (group?.beats ?? [beat]).map(b => b.id)
    const query = group ? pictureQuery(group) : beat.asset.query
    let item: AssetItem
    try {
      const count = await drawCountPicture(ctx.projectId, evidence, `count-${beat.id}-${crypto.randomBytes(3).toString('hex')}`, format)
      const drawn = { file: count.file, source: 'generated' as const, mediaType: 'image' as const, status: 'ready' as const, queryUsed: query, count }
      item = drawn
      done += 1
    } catch (err) {
      stopIfCancelled(ctx.signal)
      // eslint-disable-next-line no-console
      console.error('[generate_image] Request limit reached', err)
      item = { file: '', source: 'none', status: 'error', error: userMessageOf(err), queryUsed: query }
      failed += 1
    }
    version = await record(ctx.projectId, ids, item, ctx.chatId, tool, null)
  }
  return { done, failed, version }
}

async function runImages(
  ctx: ToolCtx,
  targets: BeatSpec[],
  allBeats: BeatSpec[],
  way: 'auto' | 'generate' | 'web',
  progress: ToolProgress,
): Promise<{ done: number; failed: number; version: number }> {
  const brief = (await readArtifact(ctx.projectId, 'brief'))?.body
  const pages = sourceUrls(brief?.theme ?? '')
  const format = brief?.format
  // Resolve the supplied source once, before broad keyword search loses the subject.
  const sourcePictures: MediaCandidate[] = []
  if (way !== 'generate') for (const url of pages) {
    try { sourcePictures.push(...await searchMedia(ctx.projectId, url, 'image', ctx.signal)) }
    catch { stopIfCancelled(ctx.signal) }
  }
  const canBrowse = await getBrowse().available()
  const spoken = (await readArtifact(ctx.projectId, 'audio'))?.body.items ?? {}
  const secondsOf = (group: PictureGroup): number =>
    group.beats.reduce(
      (total, b) => total + (spoken[b.id]?.durationSec ?? estimateDurationSec(b.narration, brief?.voice?.speed)),
      0,
    )
  const of = groupByBeatId(pictureGroups(allBeats))
  const groupOf = (beat: BeatSpec): PictureGroup =>
    of.get(beat.id) ?? { lead: beat, beats: [beat], query: beat.asset.query, plan: assetPlan(beat.asset), narration: beat.narration }
  const facts = (await readArtifact(ctx.projectId, 'research'))?.body.facts?.length ?? 0
  const ways = new Map<string, ImageWayChoice>()
  if (way === 'auto' && !sourcePictures.length) {
    const unplanned: { id: string; query: string }[] = []
    for (const beat of targets) {
      const group = groupOf(beat)
      const plan = group.plan
      if (plan.way) ways.set(beat.id, { way: plan.way, en: plan.en, ja: plan.ja })
      else unplanned.push({ id: beat.id, query: pictureQuery(group) })
    }
    if (unplanned.length) {
      const asked = await decideWays(ctx.projectId, unplanned, canBrowse, ctx.signal, { theme: brief?.theme, facts })
      for (const [id, choice] of asked) ways.set(id, choice)
    }
  } else {
    for (const beat of targets) {
      const plan = groupOf(beat).plan
      ways.set(beat.id, { way: way === 'auto' ? 'web' : way, en: plan.en, ja: plan.ja })
    }
  }

  const before = await readArtifact(ctx.projectId, 'assets')
  let done = 0
  let failed = 0
  let version = before?.version ?? 0
  progress.count(0, targets.length)

  const width = adaptiveLimit(imageConcurrency())
  await mapLimit(targets, width, async (beat) => {
    stopIfCancelled(ctx.signal)
    const group = groupOf(beat)
    const ids = group.beats.map((b) => b.id)
    const query = pictureQuery(group)
    if (!query) {
      failed += 1
      return
    }
    const choice: ImageWayChoice = ways.get(beat.id) ?? { way: 'generate' as ImageWay }
    const order: ImageWay[] =
      way !== 'auto' ? [way]
      : choice.way === 'video' ? ['video', 'web', 'generate']
      : choice.way === 'web' ? ['web', 'generate']
      : canBrowse ? ['generate', 'web'] : ['generate']

    let saved = false
    let lastError = 'Cannot prepare image.'
    const explicitUrl = sourceUrls(query)[0]
    const preferred = explicitUrl
      ? await searchMedia(ctx.projectId, explicitUrl, 'image', ctx.signal).catch(err => { stopIfCancelled(ctx.signal); lastError = userMessageOf(err); return [] })
      : sourcePictures
    if (preferred.length) {
      const index = allBeats.findIndex(b => b.id === beat.id)
      const sentenceIndex = beat.sentenceId ? [...new Set(allBeats.map(b => b.sentenceId))].indexOf(beat.sentenceId) : index
      const keywords = query.match(/\u5e97\u5185|\u5916\u89b3|\u30ef\u30a4\u30f3|\u4e32\u713c|\u30d1\u30b9\u30bf|\u6599\u7406|\u30a2\u30af\u30bb\u30b9|\u5165\u53e3|\u30bb\u30e9\u30fc/g) ?? []
      const score = (c: MediaCandidate) => keywords.filter(w => c.title.includes(w)).length
      const ranked = [...preferred].sort((a,b)=>score(b)-score(a))
      const matches = ranked.filter(c => score(c) === score(ranked[0]))
      const chosen = matches[Math.max(0,sentenceIndex) % matches.length]
      for (const candidate of [chosen, ...ranked.filter(c=>c.id!==chosen.id)].slice(0,3)) {
        try {
          const file = await importCandidate(candidate, projectFile(ctx.projectId, `assets/${crypto.randomUUID()}`), 8, 0, ctx.signal, format)
          await cropFileToFormat(file, format)
          version = await record(ctx.projectId, ids, {file:path.relative(projectFile(ctx.projectId,'.'),file).replace(/\\/g,'/'),source:'web',mediaType:'image',status:'ready',queryUsed:query,sourceUrl:candidate.sourceUrl,credit:`Source page: ${candidate.sourceUrl}`}, ctx.chatId)
          saved = true; break
        } catch (err) { stopIfCancelled(ctx.signal); lastError = userMessageOf(err) }
      }
    }
    // A named page is an explicit source: do not substitute another shop or invent a photo.
    if (pages.length && !sourcePictures.length && !explicitUrl && way !== 'generate') lastError = 'Cannot retrieve photos. Try image search.'
    const attempts = saved || explicitUrl || preferred.length || (pages.length && way !== 'generate') ? [] : order
    let missed: string | undefined
    let weak: ImagePick | undefined
    for (const attempt of attempts) {
      try {
        const item = await produce(
          ctx.projectId,
          { id: beat.id, query, narration: group.narration, theme: brief?.theme, look: brief?.look, references: attachedNotes(brief?.references, group.plan.refIds), seconds: secondsOf(group) },
          attempt,
          { en: choice.en, ja: choice.ja, missed, signal: ctx.signal, onRateLimit: width.watch() },
        )
        checkActivity()
        if (targets.length === 1) {
          progress.preview({
            before: fileUrl(ctx.projectId, before?.body.items[beat.id]?.file),
            after: fileUrl(ctx.projectId, item.file),
            beatId: beat.id,
          })
        }
        version = await record(ctx.projectId, ids, item, ctx.chatId)
        saved = true
        break
      } catch (err) {
        checkActivity()
        stopIfCancelled(ctx.signal)
        lastError = userMessageOf(err)
        missed = [missed, missedLine(attempt, err)].filter(Boolean).join(' / ')
        weak = pickOf(err) ?? weak
        // The month is used up: say so on the scene, rather than whatever the
        // next way of getting a picture fails with.
      }
    }
    if (saved) done += 1
    else {
      failed += 1
      version = await record(
        ctx.projectId,
        ids,
        {
          file: before?.body.items[beat.id]?.file ?? '',
          source: 'none',
          ...(weak ? { pick: { ...weak, missed } } : {}),
          status: 'error',
          error: lastError,
          queryUsed: query,
        },
        ctx.chatId,
      )
    }
    const at = allBeats.findIndex((b) => b.id === beat.id) + 1
    progress.count(done, targets.length)
    progress.state({ count: { done, total: targets.length, failed } })
    progress.label('Creating images')
    progress.detail(`${done + failed}/${targets.length} · Scene ${at}`)
  })

  return { done, failed, version }
}

export async function findImage(
  ctx: ToolCtx,
  input: { beatId: string; query?: string },
): Promise<ToolResult> {
  if (!(await getBrowse().available())) {
    throw new AppError('browse_unavailable', 'Image search is unavailable.', 501)
  }
  if (input.query?.trim()) {
    await updateBeat({ ...ctx, chatId: undefined }, { beatId: input.beatId, query: input.query })
  }
  return imagesTool(ctx, { beatIds: [input.beatId], way: 'web' }, 'find_image')
}

/** Exact selection shared by the editor and chat. No LLM and no automatic substitution. */
export async function selectImage(ctx: ToolCtx, input: { beatIds: string[]; candidateId?: string; url?: string }): Promise<ToolResult> {
  return runTool(ctx, 'select_image', input, 'Importing the selected image', async progress => {
    const beats = await requireBeats(ctx.projectId)
    const ids = [...new Set(input.beatIds)]
    if (!ids.length || ids.some(id=>!beats.some(b=>b.id===id))) throw notFound('This scene')
    if (!!input.url === !!input.candidateId) throw new AppError('bad_selection', 'Choose an image or enter its URL.')
    const candidates = input.url ? await searchMedia(ctx.projectId,input.url,'image',ctx.signal) : [candidateFor(ctx.projectId,input.candidateId!)]
    if (candidates.length !== 1 || candidates[0].kind !== 'image') throw new AppError('choose_image', 'Multiple images found. Choose one image from the results.')
    const candidate = candidates[0]
    const original = await importCandidate(candidate,projectFile(ctx.projectId,`assets/${crypto.randomUUID()}`),8,0,ctx.signal,await formatOf(ctx.projectId))
    let version = 0
    for (const [i,id] of ids.entries()) {
      const beat = (await requireBeats(ctx.projectId)).find(b=>b.id===id)
      if (!beat) throw notFound('This scene')
      const file = i === 0 ? original : projectFile(ctx.projectId,`assets/${crypto.randomUUID()}${path.extname(original)}`)
      if (i) await fs.copyFile(original,file)
      const rel = path.relative(projectFile(ctx.projectId,'.'),file).replace(/\\/g,'/')
      version = await record(ctx.projectId,[id],{file:rel,source:'web',mediaType:'image',status:'ready',queryUsed:beat.asset.query,sourceUrl:candidate.sourceUrl,credit:`${candidate.title} · ${candidate.sourceUrl}`,selectedByUser:true},ctx.chatId,'select_image',null)
      progress.count(i+1,ids.length)
    }
    return {result:{ok:true,kind:'assets',version,summary:`Scenes updated: ${ids.length}`},label:'Selected image applied',refs:[{kind:'assets',version}],logged:{kind:'assets',to:version,summary:`${ids.length} scenes`}}
  })
}
