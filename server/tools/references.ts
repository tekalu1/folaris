import { randomUUID } from 'node:crypto'
import {
  MAX_REFERENCES,
  cleanTags,
  isReferenceUrl,
  normalizeMemo,
  normalizeTagName,
  referenceTags,
  referenceHost,
  referenceSite,
  referenceTitle,
  youtubePreview,
} from '../../shared/references'
import type { BriefBody, MediaCandidate, RefTag, Reference } from '../../shared/types'
import { readArtifact, updateArtifact } from '../artifacts/store'
import { readAttachment } from '../attachments/store'
import { AppError, notFound } from '../lib/errors'
import { type DesignCandidate, designWords, searchDesign } from '../providers/design'
import { videoIdOf } from '../providers/reference-metadata'
import { searchMedia } from '../providers/media'
import { findClip } from '../video/jobs'
import type { ToolResult } from './brief'
import { type ToolCtx, runTool } from './context'


export interface AddReferenceInput {
  url?: string
  attachmentId?: string
  clipId?: string
  kind?: 'image' | 'video'
  preview?: string
  title?: string
  durationSec?: number
  tags?: string[]
  memo?: string
}

const TITLE_CHARS = 120

function cleanTitle(text: string | undefined): string | undefined {
  const line = text?.replace(/\s+/g, ' ').trim()
  return line ? line.slice(0, TITLE_CHARS) : undefined
}

function bareName(name: string): string {
  return name.replace(/\.[^.]+$/, '') || name
}

async function describe(
  projectId: string,
  input: AddReferenceInput,
  by: RefTag['by'],
): Promise<Omit<Reference, 'id' | 'by' | 'at'>> {
  const given = [input.url, input.attachmentId, input.clipId].filter((v) => v !== undefined && v !== '')
  if (given.length !== 1) {
    throw new AppError('bad_reference', 'Provide exactly one URL, attachment or project video.')
  }
  if (input.preview !== undefined && !isReferenceUrl(input.preview)) {
    throw new AppError('bad_url', 'Use an HTTP or HTTPS preview URL.')
  }
  const tags = cleanTags((input.tags ?? []).map((name) => ({ name, by })))
  const memo = normalizeMemo(input.memo)
  const extra = {
    ...(input.durationSec ? { durationSec: input.durationSec } : {}),
    ...(tags.length ? { tags } : {}),
    ...(memo ? { memo } : {}),
  }

  if (input.attachmentId) {
    const meta = await readAttachment(projectId, input.attachmentId)
    if (!meta) throw notFound('Attachment')
    if (meta.kind !== 'image' && meta.kind !== 'video') {
      throw new AppError('bad_reference', 'References must be images, videos or URLs.')
    }
    return { kind: meta.kind, title: cleanTitle(input.title) ?? bareName(meta.name), file: `attachments/${meta.id}`, ...extra }
  }

  if (input.clipId) {
    const clip = await findClip(projectId, input.clipId)
    return {
      kind: 'video',
      title: cleanTitle(input.title) ?? cleanTitle(clip.prompt) ?? 'Project video',
      file: clip.file,
      durationSec: input.durationSec ?? clip.durationSec,
      ...(tags.length ? { tags } : {}),
      ...(memo ? { memo } : {}),
    }
  }

  const url = (input.url ?? '').trim()
  if (!isReferenceUrl(url)) throw new AppError('bad_url', 'Use an HTTP or HTTPS URL.')
  const preview = input.preview ?? youtubePreview(url)
  return {
    kind: input.kind ?? 'url',
    title: cleanTitle(input.title) ?? referenceTitle(url),
    url,
    site: referenceSite(url),
    host: referenceHost(url),
    ...(preview ? { preview } : {}),
    ...extra,
  }
}

function target(url: string) {
  return videoIdOf(url) ?? url
}

function sameTarget(a: Pick<Reference, 'url' | 'file' | 'kind'>, b: Pick<Reference, 'url' | 'file' | 'kind'>): boolean {
  if (a.file || b.file) return a.file === b.file
  if (a.url && b.url && videoIdOf(a.url)) return target(a.url) === target(b.url)
  return a.url === b.url && a.kind === b.kind
}

function withReferences(body: BriefBody, list: Reference[]): BriefBody {
  const { references: _old, ...rest } = body
  return list.length ? { ...rest, references: list } : rest
}

const DROPPED_MAX = 200

function withDropped(body: BriefBody, list: string[]): BriefBody {
  const { droppedRefs: _old, ...rest } = body
  return list.length ? { ...rest, droppedRefs: list.slice(-DROPPED_MAX) } : rest
}

function requireBody(body: BriefBody | undefined): BriefBody {
  if (!body) throw notFound('This video')
  return body
}

export function updateReference(
  projectId: string,
  refId: string,
  tool: string,
  change: (latest: Reference) => Partial<Pick<Reference,
    'planId' | 'metadata' | 'analysis' | 'corrections' | 'reasons' | 'policies' | 'memo'
  >>,
) {
  return updateArtifact(projectId, 'brief', { tool }, (current) => {
    const body = requireBody(current)
    const list = body.references ?? []
    const target = list.find((ref) => ref.id === refId)
    if (!target) throw notFound('Reference')
    const next = { ...target, ...change(target) }
    return withReferences(body, list.map((ref) => ref === target ? next : ref))
  }, { keepInputs: true })
}

export async function addReference(
  ctx: ToolCtx,
  input: AddReferenceInput,
  options: { tool: string },
): Promise<ToolResult & { refId: string }> {
  const { tool } = options
  return runTool(ctx, tool, input, 'Adding reference…', async () => {
    const described = await describe(ctx.projectId, input, tool === 'manual' ? 'user' : 'ai')
    let refId = ''
    let added = false
    const envelope = await updateArtifact(
      ctx.projectId,
      'brief',
      { tool },
      (current) => {
        const dropped = current?.droppedRefs ?? []
        const body =
          tool === 'manual' && described.url && dropped.some(url => target(url) === target(described.url!))
            ? withDropped(requireBody(current), dropped.filter((url) => target(url) !== target(described.url!)))
            : requireBody(current)
        const list = body.references ?? []
        const same = list.find((r) => sameTarget(r, described))
        if (same) {
          refId = same.id
          return body
        }
        if (list.length >= MAX_REFERENCES) {
          throw new AppError('too_many', `Reference limit: ${MAX_REFERENCES}.`)
        }
        const reference: Reference = {
          id: `r-${randomUUID().slice(0, 8)}`,
          by: tool === 'manual' ? 'user' : 'ai',
          ...described,
          at: new Date().toISOString(),
        }
        refId = reference.id
        added = true
        return withReferences(body, [...list, reference])
      },
      { keepInputs: true },
    )
    const summary = described.title
    return {
      result: { ok: true, kind: 'brief', version: envelope.version, summary, refId } as ToolResult & { refId: string },
      label: added ? 'Reference added' : 'Reference already added',
      detail: summary,
      refs: [{ kind: 'brief' as const, version: envelope.version }],
      ...(added ? { decided: [{ item: 'refs' as const, count: 1 }] } : {}),
      logged: { kind: 'brief' as const, to: envelope.version, summary },
    }
  })
}

export async function removeReference(
  ctx: ToolCtx,
  input: { refId: string },
  options: { tool: string },
): Promise<ToolResult> {
  const { tool } = options
  return runTool(ctx, tool, input, 'Removing reference…', async () => {
    let title = ''
    const envelope = await updateArtifact(
      ctx.projectId,
      'brief',
      { tool },
      (current) => {
        const body = requireBody(current)
        const list = body.references ?? []
        const gone = list.find((r) => r.id === input.refId)
        if (!gone) throw notFound('Reference')
        title = gone.title
        const rest = withReferences(body, list.filter((r) => r.id !== input.refId))
        if (tool !== 'manual' || gone.by !== 'ai' || !gone.url) return rest
        const dropped = body.droppedRefs ?? []
        return dropped.includes(gone.url) ? rest : withDropped(rest, [...dropped, gone.url])
      },
      { keepInputs: true },
    )
    return {
      result: { ok: true, kind: 'brief', version: envelope.version, summary: title } as ToolResult,
      label: 'Reference removed',
      detail: title,
      refs: [{ kind: 'brief' as const, version: envelope.version }],
      logged: { kind: 'brief' as const, to: envelope.version, summary: title },
    }
  })
}

export async function setReferenceTags(
  ctx: ToolCtx,
  input: { refId: string; tags: string[] },
  options: { tool: string },
): Promise<ToolResult> {
  const { tool } = options
  const by: RefTag['by'] = tool === 'manual' ? 'user' : 'ai'
  return runTool(ctx, tool, input, 'Tagging…', async () => {
    let summary = ''
    const envelope = await updateArtifact(
      ctx.projectId,
      'brief',
      { tool },
      (current) => {
        const body = requireBody(current)
        const list = body.references ?? []
        const target = list.find((r) => r.id === input.refId)
        if (!target) throw notFound('Reference')
        const had = new Map(referenceTags(target).map((t) => [t.name.toLowerCase(), t]))
        const next = cleanTags(
          input.tags.flatMap((raw) => {
            const name = normalizeTagName(raw)
            return name ? [had.get(name.toLowerCase()) ?? { name, by }] : []
          }),
        )
        summary = next.length ? next.map((t) => t.name).join('·') : 'None'
        const replaced = list.map((r) => {
          if (r.id !== input.refId) return r
          const { tag: _old, tags: _tags, ...rest } = r
          return next.length ? { ...rest, tags: next } : rest
        })
        return withReferences(body, replaced)
      },
      { keepInputs: true },
    )
    return {
      result: { ok: true, kind: 'brief', version: envelope.version, summary } as ToolResult,
      label: 'Tags updated',
      detail: summary,
      refs: [{ kind: 'brief' as const, version: envelope.version }],
      logged: { kind: 'brief' as const, to: envelope.version, summary },
    }
  })
}

export async function setReferenceMemo(
  ctx: ToolCtx,
  input: { refId: string; memo: string },
  options: { tool: string },
): Promise<ToolResult> {
  const { tool } = options
  return runTool(ctx, tool, input, 'Saving note…', async () => {
    const memo = normalizeMemo(input.memo)
    const summary = memo ?? 'None'
    const envelope = await updateReference(ctx.projectId, input.refId, tool, () => ({ memo: memo ?? undefined }))
    return {
      result: { ok: true, kind: 'brief', version: envelope.version, summary } as ToolResult,
      label: 'Note saved',
      detail: summary,
      refs: [{ kind: 'brief' as const, version: envelope.version }],
      logged: { kind: 'brief' as const, to: envelope.version, summary },
    }
  })
}


export const FIND_MAX = 6
const QUERY_CHARS = 200

export const FIND_SOURCES = ['youtube', 'web', 'design'] as const
type FindSource = (typeof FIND_SOURCES)[number]

export interface FindReferencesInput {
  tag?: string
  query?: string
  count?: number
  sources?: FindSource[]
}

function fromVideo(item: MediaCandidate, tag: string | undefined): AddReferenceInput {
  return {
    url: item.sourceUrl,
    title: item.title,
    ...(item.previewUrl ? { preview: item.previewUrl } : {}),
    ...(item.durationSec ? { durationSec: Math.round(item.durationSec) } : {}),
    ...(tag ? { tags: [tag] } : {}),
  }
}

function fromPicture(item: MediaCandidate, tag: string | undefined): AddReferenceInput {
  return {
    url: item.sourceUrl,
    kind: 'image',
    title: item.title,
    ...(item.previewUrl ? { preview: item.previewUrl } : {}),
    ...(tag ? { tags: [tag] } : {}),
  }
}

function fromDesign(item: DesignCandidate, tag: string | undefined): Omit<Reference, 'id' | 'by' | 'at'> | undefined {
  if (!isReferenceUrl(item.url) || (item.preview && !isReferenceUrl(item.preview))) return undefined
  const title = cleanTitle(item.title)
  if (!title) return undefined
  return {
    kind: 'url',
    title,
    url: item.url,
    site: 'design',
    host: item.host,
    ...(item.preview ? { preview: item.preview } : {}),
    ...(tag ? { tags: [{ name: tag, by: 'ai' as const }] } : {}),
  }
}

function interleave<T>(lists: T[][]): T[] {
  const out: T[] = []
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) {
    for (const list of lists) if (list[i]) out.push(list[i]!)
  }
  return out
}

export async function findReferences(
  ctx: ToolCtx,
  input: FindReferencesInput,
  options: { tool: string; planId?: string },
): Promise<ToolResult & { added: { refId: string; title: string; url?: string }[] }> {
  const { tool } = options
  return runTool(ctx, tool, input, 'Finding references…', async () => {
    const brief = requireBody((await readArtifact(ctx.projectId, 'brief'))?.body)
    const tag = input.tag ? (normalizeTagName(input.tag) ?? undefined) : undefined
    const query = (input.query?.trim() || `${brief.theme.trim() || brief.title} ${tag ?? ''}`)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, QUERY_CHARS)
    const count = Math.min(FIND_MAX, Math.max(1, Math.round(input.count ?? 3)))

    const sources = new Set<FindSource>(input.sources?.length ? input.sources : FIND_SOURCES)

    const failed: string[] = []
    const guarded = <T>(name: FindSource, run: () => Promise<T[]>) =>
      sources.has(name)
        ? run().catch(() => {
            failed.push(name)
            return [] as T[]
          })
        : Promise.resolve([] as T[])
    const words = designWords(query)
    const [videos, pictures, designs] = await Promise.all([
      guarded('youtube', () => searchMedia(ctx.projectId, query, 'video', ctx.signal)),
      guarded('web', () => searchMedia(ctx.projectId, query, 'image', ctx.signal)),
      guarded('design', () => searchDesign([...new Set(words)], ctx.signal)),
    ])
    ctx.signal?.throwIfAborted()
    const fromSearch = async (raw: AddReferenceInput) => describe(ctx.projectId, raw, 'ai').catch(() => undefined)
    const lists = [
      await Promise.all(videos.map((v) => fromSearch(fromVideo(v, tag)))),
      await Promise.all(pictures.map((p) => fromSearch(fromPicture(p, tag)))),
      designs.map((d) => fromDesign(d, tag)),
    ]
    const candidates: Omit<Reference, 'id' | 'by' | 'at'>[] = []
    for (const described of interleave(lists)) {
      if (described && !candidates.some((c) => c.url === described.url)) candidates.push(described)
    }

    const added: { refId: string; title: string; url?: string }[] = []
    const envelope = await updateArtifact(
      ctx.projectId,
      'brief',
      { tool },
      (current) => {
        const body = requireBody(current)
        const list = body.references ?? []
        ctx.signal?.throwIfAborted()
        const plan = body.referencePlan
        if (options.planId && (plan?.id !== options.planId || plan.status !== 'confirmed' || plan.searched)) {
          throw new AppError('stale_plan', 'Collection plan changed.')
        }
        const dropped = new Set(body.droppedRefs?.map(target))
        const at = new Date().toISOString()
        const room = Math.max(0, Math.min(count, MAX_REFERENCES - list.length))
        const placed: Reference[] = []
        for (const candidate of candidates) {
          if (placed.length >= room) break
          if (candidate.url && dropped.has(target(candidate.url))) continue
          if ([...list, ...placed].some((r) => r.url && candidate.url && target(r.url) === target(candidate.url))) continue
          placed.push({ id: `r-${randomUUID().slice(0, 8)}`, by: tool === 'manual' ? 'user' : 'ai', ...candidate, ...(options.planId ? { planId: options.planId } : {}), at })
        }
        added.splice(0, added.length, ...placed.map((r) => ({ refId: r.id, title: r.title, ...(r.url ? { url: r.url } : {}) })))
        return {
          ...withReferences(body, [...list, ...placed]),
          ...(options.planId && plan ? { referencePlan: { ...plan, searched: !failed.length,
            searchError: failed.length ? 'Search failed. Try again.' : undefined } } : {}),
          refsFind: { at, added: placed.length, ...(tag ? { tag } : {}) },
        }
      },
      { keepInputs: true },
    )
    const summary = added.length ? `${added.length} results (${query})` : `0 results (${query})`
    return {
      result: {
        ok: true,
        kind: 'brief',
        version: envelope.version,
        summary,
        added,
        ...(failed.length ? { failed } : {}),
      } as ToolResult & { added: typeof added },
      label: added.length ? 'Reference added' : 'No references found',
      detail: query,
      refs: [{ kind: 'brief' as const, version: envelope.version }],
      ...(added.length ? { decided: [{ item: 'refs' as const, count: added.length }] } : {}),
      logged: { kind: 'brief' as const, to: envelope.version, summary },
    }
  })
}
