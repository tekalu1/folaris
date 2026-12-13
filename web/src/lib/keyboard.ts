interface KeyTarget {
  isContentEditable?: boolean
  closest?: (selector: string) => unknown
}

export function isTypingTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as KeyTarget
  if (el.isContentEditable === true) return true
  return typeof el.closest === 'function' && el.closest('input, textarea, select, [contenteditable=true]') !== null
}

export interface SpaceKey {
  key: string
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  isComposing?: boolean
  repeat?: boolean
}

export function spacePlays(e: SpaceKey, target: unknown): boolean {
  if (e.key !== ' ' || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.repeat) return false
  if (isTypingTarget(target)) return false
  const el = target as KeyTarget | null
  return !(el && typeof el.closest === 'function' && el.closest('button') !== null)
}

export interface HistoryKey {
  key: string
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  isComposing?: boolean
  repeat?: boolean
}

export function historyKey(e: HistoryKey, target: unknown, allowed?: { undo: boolean; redo: boolean }): 'undo' | 'redo' | null {
  if (e.isComposing || e.repeat || e.altKey) return null
  if (!e.ctrlKey && !e.metaKey) return null
  if (e.key.toLowerCase() !== 'z') return null
  if (isTypingTarget(target)) return null
  const action = e.shiftKey ? 'redo' : 'undo'
  return allowed && !allowed[action] ? null : action
}