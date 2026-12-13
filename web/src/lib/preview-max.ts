import { useCallback, useEffect, useState } from 'react'
import { isTypingTarget } from './keyboard'

export interface MaxKey {
  key: string
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  isComposing?: boolean
  repeat?: boolean
  defaultPrevented?: boolean
  typing?: boolean
}

export function maxKey(e: MaxKey, max: boolean): boolean | null {
  if (e.isComposing || e.defaultPrevented || e.typing) return null
  if (e.key === 'Escape') return max ? false : null
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return null
  if (e.key === 'f' || e.key === 'F') return !max
  return null
}

export function usePreviewMax(scope: string, enabled = true): [boolean, (on: boolean) => void] {
  const [state, setState] = useState({ scope, on: false })
  const max = enabled && state.scope === scope && state.on
  const setMax = useCallback((on: boolean) => setState({ scope, on }), [scope])
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      const next = maxKey({ key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, isComposing: e.isComposing, repeat: e.repeat, defaultPrevented: e.defaultPrevented, typing: isTypingTarget(e.target) }, max)
      if (next === null) return
      e.preventDefault()
      setMax(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled, max, setMax])
  return [max, setMax]
}
