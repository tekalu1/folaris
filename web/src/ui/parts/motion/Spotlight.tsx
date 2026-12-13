import { animate, motion, useMotionValue, useReducedMotionConfig, type MotionValue } from 'motion/react'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { springOf, timeOf } from './values'

const PAD = 0.012

interface SpotlightProps {
  target: string | null
  className?: string
  children: ReactNode
}

export function Spotlight({ target, className = '', children }: SpotlightProps) {
  const reduced = Boolean(useReducedMotionConfig())
  const frame = useRef<HTMLDivElement | null>(null)
  const left = useMotionValue(0)
  const top = useMotionValue(0)
  const width = useMotionValue(0)
  const height = useMotionValue(0)
  const opacity = useMotionValue(0)
  const started = useRef(false)

  useLayoutEffect(() => {
    const box = frame.current
    if (!box) return
    if (!started.current) {
      started.current = true
      left.jump(box.clientWidth / 2)
      top.jump(box.clientHeight / 2)
    }
    const place = (now: boolean) => {
      const el = target ? box.querySelector<HTMLElement>(`[data-spot="${target}"]`) : null
      if (!el) {
        animate(opacity, 0, timeOf('base'))
        return
      }
      const a = box.getBoundingClientRect()
      const b = el.getBoundingClientRect()
      const pad = a.width * PAD
      const to: [MotionValue<number>, number][] = [
        [left, b.left - a.left - pad],
        [top, b.top - a.top - pad],
        [width, b.width + pad * 2],
        [height, b.height + pad * 2],
      ]
      for (const [value, next] of to) {
        if (now || reduced) value.jump(next)
        else animate(value, next, springOf('move'))
      }
      animate(opacity, 1, timeOf('base'))
    }
    place(false)
    let first = true
    const watch = new ResizeObserver(() => {
      if (first) {
        first = false
        return
      }
      place(true)
    })
    watch.observe(box)
    return () => watch.disconnect()
  }, [target, reduced, left, top, width, height, opacity])

  return (
    <div ref={frame} className={`@container relative overflow-hidden ${className}`}>
      {children}
      <motion.span
        aria-hidden="true"
        style={{ left, top, width, height, opacity }}
        className="pointer-events-none absolute z-4 rounded-[1.4cqw] shadow-[0_0_0_200cqw_var(--c-spot)]"
      />
    </div>
  )
}
