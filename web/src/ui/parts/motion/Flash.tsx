import { animate } from 'motion/react'
import { useEffect, useRef } from 'react'
import { timeOf } from './values'

const LIGHT = 0.22
const DURATION = 1400

interface FlashProps {
  signal: number | string
  targets?: readonly string[]
  className?: string
}

function findTargets(targets: readonly string[]): HTMLElement[] {
  const wanted = new Set(targets)
  const out: HTMLElement[] = []
  for (const el of document.querySelectorAll<HTMLElement>('[data-track], [data-scene], [data-preview]')) {
    const keys = [
      el.dataset.track ? `track:${el.dataset.track}` : '',
      el.dataset.scene ? `scene:${el.dataset.scene}` : '',
      el.dataset.preview !== undefined ? 'preview' : '',
    ]
    if (keys.some((key) => key && wanted.has(key))) out.push(el)
  }
  return out
}

export function Flash({ signal, targets = [], className = '' }: FlashProps) {
  const glow = useRef<HTMLSpanElement | null>(null)
  const latest = useRef(targets)
  latest.current = targets
  const seen = useRef(signal)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      seen.current = signal
      return
    }
    if (seen.current === signal) return
    seen.current = signal
    if (!signal) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const css = getComputedStyle(document.documentElement)
    const light = css.getPropertyValue('--c-flash').trim()
    const ring = css.getPropertyValue('--sp-1').trim()
    const found = latest.current.length ? findTargets(latest.current) : []
    if (found.length) {
      for (const el of found) {
        el.animate(
          [
            { boxShadow: `0 0 0 ${ring} ${light}`, filter: 'brightness(1.3)' },
            { boxShadow: `0 0 0 0 ${light}`, filter: 'brightness(1)' },
          ],
          { duration: DURATION, easing: 'ease-out' },
        )
      }
      return
    }
    if (glow.current) animate(glow.current, { opacity: [LIGHT, 0] }, timeOf('slow'))
  }, [signal])
  return <span ref={glow} data-preview="" aria-hidden="true" className={`pointer-events-none absolute inset-0 bg-ink-2 opacity-0 ${className}`} />
}