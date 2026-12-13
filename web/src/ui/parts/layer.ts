import { useEffect, useLayoutEffect, useRef } from 'react'

const stack: { readonly current: () => void }[] = []

function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.isComposing) return
  const top = stack[stack.length - 1]
  if (!top) return
  e.preventDefault()
  e.stopPropagation()
  top.current()
}

export function useEscapeLayer(active: boolean, onEscape: () => void): void {
  const handler = useRef(onEscape)
  useLayoutEffect(() => {
    handler.current = onEscape
  })
  useEffect(() => {
    if (!active) return
    const entry = handler
    if (stack.length === 0) window.addEventListener('keydown', onKey, true)
    stack.push(entry)
    return () => {
      const at = stack.lastIndexOf(entry)
      if (at >= 0) stack.splice(at, 1)
      if (stack.length === 0) window.removeEventListener('keydown', onKey, true)
    }
  }, [active])
}

export const TABBABLE = [
  'button:not(:disabled):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  'input:not(:disabled):not([tabindex="-1"])',
  'textarea:not(:disabled):not([tabindex="-1"])',
  'select:not(:disabled):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')
