import { useReducedMotionConfig } from 'motion/react'
import { useCallback } from 'react'

export function useGlide(): (box: HTMLElement, top: number) => void {
  const reduced = Boolean(useReducedMotionConfig())
  return useCallback((box: HTMLElement, top: number) => box.scrollTo({ top, behavior: reduced ? 'auto' : 'smooth' }), [reduced])
}
