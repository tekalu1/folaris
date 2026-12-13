import { animate, motion, useMotionValue, useReducedMotionConfig } from 'motion/react'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { TINT } from './tint'
import { springOf } from './values'

interface WidenProps {
  open: boolean
  closed: number
  width: number
  surface: string
  className?: string
  children: ReactNode
}

const DROP_SWELL = 1.3
const GOO_SOFTNESS = 1 / 6

export function Widen({ open, closed, width, surface, className = '', children }: WidenProps) {
  const reduced = Boolean(useReducedMotionConfig())
  const size = useMotionValue(open ? width : closed)
  const dropX = useMotionValue(open ? closed - width : 0)
  const dropScale = useMotionValue(1)
  const filterId = `goo${useId().replace(/[^a-z0-9]/gi, '')}`
  const target = useRef(open ? width : closed)
  const wasOpen = useRef(open)

  useEffect(() => {
    const next = open ? width : closed
    if (next === target.current) return
    target.current = next
    const toggled = wasOpen.current !== open
    wasOpen.current = open
    if (reduced || !toggled) {
      size.jump(next)
      dropX.jump(closed - next)
      dropScale.jump(1)
      return
    }
    if (open) {
      animate(size, next, springOf('morph'))
      animate(dropX, closed - next, springOf('pop'))
      void animate(dropScale, DROP_SWELL, springOf('pop')).then(() => animate(dropScale, 1, springOf('pop')))
      return
    }
    animate(size, next, springOf('pop'))
    animate(dropX, 0, springOf('morph'))
    animate(dropScale, 1, springOf('morph'))
  }, [open, width, closed, reduced, size, dropX, dropScale])

  return (
    <motion.div className={`${className} ${reduced ? `${surface} ${TINT}` : ''}`} style={{ width: size }}>
      {reduced ? null : (
        <>
          <svg aria-hidden="true" focusable="false" className="absolute size-0">
            <filter id={filterId} x="-20%" y="-60%" width="140%" height="220%" colorInterpolationFilters="sRGB">
              <feGaussianBlur in="SourceGraphic" stdDeviation={closed * GOO_SOFTNESS} result="blur" />

              <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7" result="goo" />
              <feComposite in="SourceGraphic" in2="goo" operator="atop" />
            </filter>
          </svg>

          <span aria-hidden="true" className="pointer-events-none absolute top-0 right-0 h-full" style={{ width, filter: `url(#${filterId})` }}>
            <motion.span className={`absolute top-0 right-0 h-full rounded-pill ${surface} ${TINT}`} style={{ width: size }} />
            <motion.span
              className={`absolute top-[calc(var(--sz-btn)*0.19)] right-[calc(var(--sz-btn)*0.19)] size-[calc(var(--sz-btn)*0.62)] rounded-pill ${surface} ${TINT}`}
              style={{ x: dropX, scale: dropScale }}
            />
          </span>
        </>
      )}
      {children}
    </motion.div>
  )
}
