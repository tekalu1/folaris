import { animate, motion, useMotionValue, useReducedMotionConfig } from 'motion/react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { springOf } from './values'

export function Grow({ className = '', children }: { className?: string; children: ReactNode }) {
  const reduced = Boolean(useReducedMotionConfig())
  const inner = useRef<HTMLDivElement | null>(null)
  const height = useMotionValue(0)
  const [ready, setReady] = useState(false)
  const [moving, setMoving] = useState(false)
  const measured = useRef(false)

  useLayoutEffect(() => {
    const box = inner.current
    if (!box) return
    const follow = () => {
      const next = box.offsetHeight
      if (!measured.current || reduced) {
        measured.current = true
        height.jump(next)
        setReady(true)
        return
      }
      if (next === height.get()) return
      setMoving(true)
      animate(height, next, { ...springOf('morph'), onComplete: () => setMoving(false) })
    }
    follow()
    const watch = new ResizeObserver(follow)
    watch.observe(box)
    return () => watch.disconnect()
  }, [reduced, height])

  return (
    <motion.div className={`${moving ? 'overflow-hidden' : ''} ${className}`} style={ready ? { height } : undefined}>
      <div ref={inner}>{children}</div>
    </motion.div>
  )
}
