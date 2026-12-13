import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Presence } from './motion/Presence'
import { tokenMs, tokenPx } from './motion/values'

interface TipBubbleProps {
  text: string
  kbd?: string
  id?: string
  layout?: 'float' | 'static'
}

function TipBubble({ text, kbd, id, layout = 'float' }: TipBubbleProps) {
  return (
    <span
      id={id}
      role={id ? 'tooltip' : undefined}
      className={`${layout === 'static' ? 'inline-block' : 'block'} w-max max-w-tip-max rounded-sm bg-ink px-sp-2 py-sp-1 text-12 font-med leading-snug text-bg shadow-pop`}
    >
      {text}
      {kbd ? <kbd className="ml-sp-1 font-body whitespace-nowrap opacity-60">{kbd}</kbd> : null}
    </span>
  )
}

const shared: { shown: boolean; lastHide: number; close: (() => void) | null } = { shown: false, lastHide: 0, close: null }

interface Place {
  left: number
  top: number
  below: boolean
}

export interface TooltipTrigger {
  ref: (el: HTMLElement | null) => void
  onPointerEnter: (e: PointerEvent<HTMLElement>) => void
  onPointerLeave: () => void
  onPointerDown: () => void
  onFocus: (e: FocusEvent<HTMLElement>) => void
  onBlur: () => void
}

export function useTooltip(text: string | undefined, kbd?: string): { trigger: TooltipTrigger; tip: ReactNode; id: string; open: boolean } {
  const id = useId()
  const anchor = useRef<HTMLElement | null>(null)
  const probe = useRef<HTMLSpanElement | null>(null)
  const timer = useRef(0)
  const shownRef = useRef(false)
  const [open, setOpen] = useState(false)
  const [used, setUsed] = useState(false)
  const [place, setPlace] = useState<Place | null>(null)

  const close = useCallback(() => {
    window.clearTimeout(timer.current)
    if (shared.close === close) shared.close = null
    if (!shownRef.current) return
    shownRef.current = false
    shared.shown = false
    shared.lastHide = performance.now()
    setOpen(false)
  }, [])

  const show = useCallback(() => {
    if (!text) return
    if (shared.close && shared.close !== close) shared.close()
    shared.close = close
    window.clearTimeout(timer.current)
    const quick = shared.shown || performance.now() - shared.lastHide < tokenMs('dur-tipgap')
    timer.current = window.setTimeout(
      () => {
        if (!anchor.current?.isConnected || shared.close !== close) return
        shownRef.current = true
        shared.shown = true
        setPlace(null)
        setUsed(true)
        setOpen(true)
      },
      quick ? 0 : tokenMs('dur-tip'),
    )
  }, [text, close])

  useLayoutEffect(() => {
    if (!open) return
    const el = anchor.current
    const box = probe.current
    if (!el || !box) return
    const r = el.getBoundingClientRect()
    const gap = tokenPx('sp-2')
    const w = box.offsetWidth
    const h = box.offsetHeight
    const left = Math.min(Math.max(r.left + r.width / 2 - w / 2, gap), window.innerWidth - w - gap)
    const above = r.top - h - gap
    setPlace(above < gap ? { left, top: r.bottom + gap, below: true } : { left, top: above, below: false })
  }, [open, text, kbd])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  useEffect(() => () => close(), [close])
  useEffect(() => {
    if (!text) close()
  }, [text, close])

  const trigger: TooltipTrigger = {
    ref: (el) => {
      anchor.current = el
    },
    onPointerEnter: (e) => {
      if (e.pointerType !== 'touch') show()
    },
    onPointerLeave: close,
    onPointerDown: close,
    onFocus: (e) => {
      if (e.currentTarget.matches(':focus-visible')) show()
    },
    onBlur: close,
  }

  const tip =
    used && text
      ? createPortal(
          <>
            {open ? (
              <span ref={probe} aria-hidden="true" className="pointer-events-none invisible fixed top-0 left-0">
                <TipBubble text={text} kbd={kbd} />
              </span>
            ) : null}
            <div className="pointer-events-none fixed z-100" style={{ left: place?.left ?? 0, top: place?.top ?? 0 }}>
              <Presence show={open && place !== null} kind="pop" from={place?.below ? 'up' : 'down'}>
                <TipBubble text={text} kbd={kbd} id={id} />
              </Presence>
            </div>
          </>,
          document.body,
        )
      : null

  return { trigger, tip, id, open: open && place !== null }
}
