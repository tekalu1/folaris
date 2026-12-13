import { referenceSite } from '../../shared/references'
import { MARK_DOC_LABEL, RESEARCH_PLAN_ID, markClock, markPlace } from '../../shared/marks'
import type { ArtifactSet, Beat, Mark, MarkDoc, MarkTarget, Shown } from '../../shared/types'
import { readArtifacts } from '../artifacts/store'
import { composeBeats } from '../artifacts/compose'
import { shownWhere } from '../chat/shown'

const QUOTE_CHARS = 60

const clip = (text: string, max = QUOTE_CHARS): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max)}(truncated)` : line
}

const pct = (value: number): string => `${Math.round(value * 100)}%`

export interface MarkContext {
  beats: Beat[]
  artifacts: ArtifactSet
  shown: readonly Shown[]
}

export async function markContext(projectId: string, shown: readonly Shown[] = []): Promise<MarkContext> {
  const artifacts = await readArtifacts(projectId)
  return { artifacts, beats: composeBeats(artifacts), shown }
}

export function seenAsPicture(ctx: MarkContext, target: MarkTarget): boolean {
  if (target.kind === 'preview') return true
  if (target.kind !== 'shown') return false
  return ctx.shown.find((s) => s.id === target.show)?.items.find((i) => i.n === target.item)?.kind === 'image'
}

export function sceneOf(ctx: MarkContext, beatId: string, sent: number): { scene: number; beat?: Beat } {
  const index = ctx.beats.findIndex((beat) => beat.id === beatId)
  return index < 0 ? { scene: sent } : { scene: index + 1, beat: ctx.beats[index] }
}

function itemText(ctx: MarkContext, target: MarkTarget): string {
  const { artifacts } = ctx
  if (target.kind === 'source') return artifacts.research?.body.sources.find((s) => s.id === target.sourceId)?.title ?? ''
  if (target.kind !== 'item') return ''
  if (target.doc === 'script') return artifacts.script?.body.sentences.find((s) => s.id === target.itemId)?.text ?? ''
  if (target.doc === 'research') return artifacts.research?.body.facts.find((f) => f.id === target.itemId)?.text ?? ''
  if (target.doc === 'brief') {
    const value = (artifacts.brief?.body as Record<string, unknown> | undefined)?.[target.itemId]
    return typeof value === 'string' ? value : ''
  }
  return ''
}

function textOf(ctx: MarkContext, doc: MarkDoc, itemId: string): string {
  if (doc === 'research' && itemId === RESEARCH_PLAN_ID) return ctx.artifacts.research?.body.plan ?? ''
  return itemText(ctx, { kind: 'item', doc, itemId })
}

function rowText(ctx: MarkContext, doc: MarkDoc, table: string, rowId: string): string {
  if (doc !== 'research' || table !== 'facts') return ''
  return ctx.artifacts.research?.body.facts.find((f) => f.id === rowId)?.text ?? ''
}

export function markWhere(ctx: MarkContext, target: MarkTarget): string {
  switch (target.kind) {
    case 'preview': {
      const { scene, beat } = sceneOf(ctx, target.beatId, target.scene)
      const area = target.w !== undefined && target.h !== undefined
      const box = area
        ? `x ${pct(target.x)}·y ${pct(target.y)}, width ${pct(target.w ?? 0)}, height ${pct(target.h ?? 0)}`
        : `x ${pct(target.x)}·y ${pct(target.y)}`
      const layer = target.layer === 'caption' ? 'Captions' : 'Visual'
      const said = beat?.narration ? `, narration “${clip(beat.narration)}”` : beat ? '' : ', scene no longer available'
      return `Production preview, scene ${scene} (beatId: ${target.beatId}${said})·${markClock(target.time)} (${target.time.toFixed(1)} seconds) · ${layer} of ${area ? 'Range' : 'Point'}·${markPlace(target)} (${box})`
    }
    case 'text': {
      const name = target.doc === 'research' && target.itemId === RESEARCH_PLAN_ID ? `Research text (item ${target.itemId})` : `Item ${target.itemId}`
      const now = textOf(ctx, target.doc, target.itemId)
      const moved = now && !now.slice(target.start, target.end).startsWith(target.quote) ? ' (text has changed)' : ''
      return `${MARK_DOC_LABEL[target.doc]}·${name} in ${target.start}–${target.end} character “${clip(target.quote)}”${moved}`
    }
    case 'row': {
      const text = rowText(ctx, target.doc, target.table, target.rowId)
      return `${MARK_DOC_LABEL[target.doc]}, table ${target.table} row ${target.rowId}${text ? `“${clip(text)}”` : ''}`
    }
    case 'item': {
      const text = itemText(ctx, target)
      return `${MARK_DOC_LABEL[target.doc]}, item ${target.itemId}${text ? `“${clip(text)}”` : ''}`
    }
    case 'source': {
      const title = itemText(ctx, target)
      return `Research source ${target.sourceId}${title ? `“${clip(title)}”` : ''}`
    }
    case 'scene': {
      const { scene, beat } = sceneOf(ctx, target.beatId, target.scene)
      return `Script scene ${scene} (beatId: ${target.beatId}${beat?.narration ? `, narration “${clip(beat.narration)}”` : ''})`
    }
    case 'reference': {
      const ref = ctx.artifacts.brief?.body.references?.find((r) => r.id === target.refId)
      if (!ref) return `References · ${target.refId} (no longer available)`
      return `References · ${target.refId}“${clip(ref.title)}”${ref.url && referenceSite(ref.url) !== 'youtube' ? ` (${ref.url})` : ''}`
    }
    case 'shown':
      return shownWhere(ctx.shown, target.show, target.item)
  }
}

function markLine(ctx: MarkContext, mark: Mark): string {
  const label = mark.label ? ` ${mark.label}` : ''
  const said = mark.comment ? `“${mark.comment}”` : '(Review this location)'
  return `- Mark ${mark.n} (${markWhere(ctx, mark.target)})${label}: ${said}`
}

export async function promptWithMarks(projectId: string, message: string, marks: readonly Mark[], shown: readonly Shown[] = []): Promise<string> {
  if (!marks.length) return message
  const ctx = await markContext(projectId, shown)
  const lines = marks.map((mark) => markLine(ctx, mark))
  const pictured = marks.filter((mark) => seenAsPicture(ctx, mark.target))
  const seen = pictured.length
    ? [`View marked images via call_op marks.look (n: []${pictured.map((m) => m.n).join(', ')}]). Scene images include annotations.`]
    : []
  const said = message || '(Marks and notes only)'
  return [said, '', `[Marks: ${marks.length}]`, ...lines, ...seen].join('\n')
}
