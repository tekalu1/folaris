import { animate, motion, useMotionValue, useReducedMotionConfig, useTransform } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { springOf, timeOf, tokenPx } from './values'

const OPEN_SHARE = 0.74
const MAX_SHARE = 0.9
const FLICK = 0.35

function clamp(n: number, min: number, max: number): number {
  return Math.min(Math.max(n, min), max)
}

interface GripHandlers {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void
  onClick: () => void
}

interface Heights {
  peek: number
  open: number
  max: number
}

interface SheetFrameProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  label: string
  grip: (handlers: GripHandlers) => ReactNode
  head: ReactNode
  children: ReactNode
  foot?: ReactNode
  footShown?: boolean
  vanish?: boolean
}

export function SheetFrame({ open, onOpenChange, label, grip, head, children, foot, footShown = true, vanish = false }: SheetFrameProps) {
  const reduced = Boolean(useReducedMotionConfig())
  const frame = useRef<HTMLDivElement | null>(null)
  const gripBox = useRef<HTMLDivElement | null>(null)
  const headBox = useRef<HTMLDivElement | null>(null)
  const body = useRef<HTMLDivElement | null>(null)
  const footBox = useRef<HTMLDivElement | null>(null)
  const footIn = useRef<HTMLDivElement | null>(null)
  const [heights, setHeights] = useState<Heights | null>(null)
  const height = useMotionValue(0)
  const visibility = useTransform(height, (v) => (vanish && v < 0.5 ? 'hidden' : 'visible'))
  const footHeight = useMotionValue(0)
  const [footMoving, setFootMoving] = useState(false)
  const footMeasured = useRef(false)
  const headShare = useMotionValue(open ? 1 : 0)
  const fade = useMotionValue(open ? 1 : 0)
  const headHeight = useTransform(headShare, (v) => Math.max(0, v) * tokenPx('sz-btn-lg'))
  const headOpacity = useTransform(headShare, (v) => clamp(v, 0, 1))
  const openRef = useRef(open)
  const dragged = useRef(false)
  const settled = useRef(false)

  const measure = useCallback(() => {
    const total = frame.current?.offsetHeight ?? 0
    const box = body.current ? getComputedStyle(body.current) : null
    const pad = box ? parseFloat(box.paddingTop) + parseFloat(box.paddingBottom) : 0
    const peek = vanish ? 0 : (gripBox.current?.offsetHeight ?? 0) + (footIn.current?.offsetHeight ?? 0) + pad
    setHeights({ peek, open: Math.max(peek, Math.round(total * OPEN_SHARE)), max: Math.max(peek, total * MAX_SHARE) })
  }, [vanish])

  useLayoutEffect(() => {
    measure()
    const watch = new ResizeObserver(measure)
    if (frame.current) watch.observe(frame.current)
    if (footIn.current) watch.observe(footIn.current)
    return () => watch.disconnect()
  }, [measure])

  useLayoutEffect(() => {
    const box = footIn.current
    if (!box) return
    const target = footShown ? box.offsetHeight : 0
    if (!footMeasured.current || reduced) {
      footMeasured.current = true
      footHeight.jump(target)
    } else if (target !== footHeight.get()) {
      setFootMoving(true)
      animate(footHeight, target, { ...springOf('morph'), onComplete: () => setFootMoving(false) })
    }
    const watch = new ResizeObserver(() => {
      if (footShown && !footHeight.isAnimating()) footHeight.jump(box.offsetHeight)
    })
    watch.observe(box)
    return () => watch.disconnect()
  }, [footShown, reduced, footHeight])

  useEffect(() => {
    if (footBox.current) footBox.current.inert = !footShown
  }, [footShown])

  const settle = useCallback(
    (toOpen: boolean, instant: boolean) => {
      if (!heights) return
      const target = toOpen ? heights.open : heights.peek
      const share = toOpen ? 1 : 0
      if (instant || reduced) {
        height.jump(target)
        headShare.jump(share)
      } else {
        animate(height, target, springOf('sheet'))
        animate(headShare, share, springOf('sheet'))
      }
      if (instant) fade.jump(share)
      else animate(fade, share, timeOf('base'))
    },
    [heights, reduced, height, headShare, fade],
  )

  useLayoutEffect(() => {
    openRef.current = open
    if (!heights) return
    settle(open, !settled.current)
    settled.current = true
  }, [open, heights, settle])

  useEffect(() => {
    if (headBox.current) headBox.current.inert = !open
    if (body.current) body.current.inert = !open
  }, [open])

  function onPointerDown(e: ReactPointerEvent<HTMLElement>) {
    if (e.button > 0 || !heights) return
    e.preventDefault()
    const h = heights
    const startY = e.clientY
    const startHeight = height.get()
    let lastY = startY
    let lastT = performance.now()
    let speed = 0
    let moved = false
    const onMove = (ev: PointerEvent) => {
      const dy = ev.clientY - startY
      if (!moved && Math.abs(dy) > tokenPx('sp-1')) {
        moved = true
        height.stop()
        headShare.stop()
        fade.stop()
      }
      if (!moved) return
      const now = performance.now()
      speed = (ev.clientY - lastY) / Math.max(1, now - lastT)
      lastY = ev.clientY
      lastT = now
      const next = clamp(startHeight - dy, h.peek, h.max)
      const share = h.open > h.peek ? clamp((next - h.peek) / (h.open - h.peek), 0, 1) : 1
      height.set(next)
      headShare.set(share)
      fade.set(share)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      if (!moved) return
      dragged.current = true
      window.setTimeout(() => {
        dragged.current = false
      }, 0)
      const toOpen = speed < -FLICK ? true : speed > FLICK ? false : height.get() > (h.peek + h.open) / 2
      if (toOpen === openRef.current) settle(toOpen, false)
      else onOpenChange(toOpen)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const handlers: GripHandlers = {
    onPointerDown,
    onClick: () => {
      if (dragged.current) return
      onOpenChange(!openRef.current)
    },
  }

  return (
    <>

      <div aria-hidden="true" className="flex-none" style={{ height: heights?.peek ?? 0 }} />
      <motion.div ref={frame} aria-hidden="true" className={`absolute inset-0 z-10 bg-scrim ${open ? '' : 'pointer-events-none'}`} style={{ opacity: fade }} onClick={() => onOpenChange(false)} />
      <motion.aside aria-label={label} className="absolute inset-x-0 bottom-0 z-20 flex flex-col overflow-hidden rounded-t-xl bg-panel shadow-pop" style={vanish ? { height, visibility } : { height }}>
        <div ref={gripBox} className="flex-none">
          {grip(handlers)}
        </div>
        <motion.div ref={headBox} className="flex-none overflow-hidden" style={{ height: headHeight, opacity: headOpacity }}>
          {head}
        </motion.div>
        <motion.div ref={body} aria-live="polite" className="min-h-0 flex-1 overflow-auto px-sp-4 py-sp-3" style={{ opacity: fade }}>
          {children}
        </motion.div>
        {foot === undefined ? null : (
          <motion.div ref={footBox} className={`flex-none ${footShown && !footMoving ? '' : 'overflow-hidden'}`} style={footShown && !footMoving ? undefined : { height: footHeight }}>
            <div ref={footIn} className="px-sp-2 pb-sp-2">
              {foot}
            </div>
          </motion.div>
        )}
      </motion.aside>
    </>
  )
}
