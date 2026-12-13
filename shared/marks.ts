import type { MarkDoc, MarkTarget } from './types'

export const MAX_MARKS = 20
export const MAX_MARK_COMMENT = 200
export const MAX_MARK_LABEL = 80
export const MAX_MARK_QUOTE = 400
export const RESEARCH_PLAN_ID = 'plan'

export const MARK_DOC_LABEL: Record<MarkDoc, string> = {
  brief: 'Brief',
  research: 'Research',
  script: 'Script',
  reference: 'Reference',
}

export function markDoc(target: MarkTarget): MarkDoc | undefined {
  switch (target.kind) {
    case 'text':
    case 'row':
    case 'item':
      return target.doc
    case 'source':
      return 'research'
    case 'scene':
      return 'script'
    case 'reference':
      return 'reference'
    case 'preview':
    case 'shown':
      return undefined
  }
}

export function markClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function markPlace(target: { x: number; y: number; w?: number; h?: number }): string {
  const cx = target.x + (target.w ?? 0) / 2
  const cy = target.y + (target.h ?? 0) / 2
  const col = cx < 0.36 ? 'Left' : cx > 0.64 ? 'Right' : ''
  const row = cy < 0.36 ? 'Top' : cy > 0.64 ? 'Bottom' : ''
  return col + row || 'Center'
}
