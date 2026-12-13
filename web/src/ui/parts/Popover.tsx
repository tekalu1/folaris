import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { TABBABLE, useEscapeLayer } from './layer'
import { Presence } from './motion/Presence'
import { tokenPx } from './motion/values'

type PopoverSide = 'below' | 'above'
type PopoverAlign = 'start' | 'center' | 'end'

const ORIGIN: Record<PopoverSide, Record<PopoverAlign, string>> = {
  below: { start: 'origin-top-left', center: 'origin-top', end: 'origin-top-right' },
  above: { start: 'origin-bottom-left', center: 'origin-bottom', end: 'origin-bottom-right' },
}

interface Place {
  left: number
  top: number
  side: PopoverSide
}

function placeOf(a: DOMRect, w: number, h: number, side: PopoverSide, align: PopoverAlign, keep?: PopoverSide): Place {
  const gap = tokenPx('sp-2')
  const belowTop = a.bottom + gap
  const aboveTop = a.top - gap - h
  const fitsBelow = belowTop + h <= window.innerHeight - gap
  const fitsAbove = aboveTop >= gap
  const s: PopoverSide = keep ?? (side === 'below' ? (fitsBelow || !fitsAbove ? 'below' : 'above') : fitsAbove || !fitsBelow ? 'above' : 'below')
  const raw = align === 'start' ? a.left : align === 'end' ? a.right - w : a.left + a.width / 2 - w / 2
  const left = Math.min(Math.max(raw, gap), Math.max(gap, window.innerWidth - w - gap))
  const top = Math.min(Math.max(s === 'below' ? belowTop : aboveTop, gap), Math.max(gap, window.innerHeight - h - gap))
  return { left, top, side: s }
}

export interface PopoverProps {
  open: boolean
  onClose: () => void
  anchor: RefObject<HTMLElement | null>
  side?: PopoverSide
  align?: PopoverAlign
  role?: 'dialog' | 'menu'
  label: string
  id?: string
  trap?: boolean
  focus?: string
  className?: string
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void
  children: ReactNode
}

export function Popover({ open, onClose, anchor, side = 'below', align = 'center', role = 'dialog', label, id, trap = false, focus = TABBABLE, className = '', onKeyDown, children }: PopoverProps) {
  const surface = useRef<HTMLDivElement | null>(null)
  const [client, setClient] = useState(false)
  const [place, setPlace] = useState<Place | null>(null)
  useEffect(() => setClient(true), [])
  const close = useRef(onClose)
  useLayoutEffect(() => {
    close.current = onClose
  })

  useEscapeLayer(open, onClose)

  const update = useCallback((keep?: PopoverSide) => {
    const a = anchor.current
    const box = surface.current
    if (!a || !box) return
    setPlace(placeOf(a.getBoundingClientRect(), box.offsetWidth, box.offsetHeight, side, align, keep))
  }, [anchor, side, align])
  const placed = useRef<PopoverSide | undefined>(undefined)
  useLayoutEffect(() => {
    placed.current = place?.side
  })

  useLayoutEffect(() => {
    if (!open || !client) return
    update()
    const follow = () => update()
    window.addEventListener('resize', follow)
    window.addEventListener('scroll', follow, true)
    const watch = typeof ResizeObserver === 'undefined' || !surface.current ? null : new ResizeObserver(() => update(placed.current))
    if (surface.current) watch?.observe(surface.current)
    return () => {
      window.removeEventListener('resize', follow)
      window.removeEventListener('scroll', follow, true)
      watch?.disconnect()
    }
  }, [open, client, update])

  useEffect(() => {
    if (!open || !client) return
    const box = surface.current
    box?.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true })
    return () => {
      const active = document.activeElement
      if (!active || active === document.body || box?.contains(active)) anchor.current?.focus({ preventScroll: true })
    }
  }, [open, client, focus, anchor])

  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => {
      const target = e.target as Node
      if (surface.current?.contains(target) || anchor.current?.contains(target)) return
      close.current()
    }
    document.addEventListener('pointerdown', down, true)
    return () => document.removeEventListener('pointerdown', down, true)
  }, [open, anchor])

  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    onKeyDown?.(e)
    if (e.defaultPrevented || e.key !== 'Tab') return
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>(TABBABLE)]
    const first = items[0]
    const last = items[items.length - 1]
    const atEdge = !first || (e.shiftKey ? document.activeElement === first : document.activeElement === last)
    if (!atEdge) return
    if (trap) {
      e.preventDefault()
      ;(e.shiftKey ? last : first)?.focus()
    } else {
      anchor.current?.focus({ preventScroll: true })
      onClose()
    }
  }

  if (!client) return null
  const at = place ?? { left: 0, top: 0, side }
  return createPortal(
    <div className={`fixed z-90 ${open ? '' : 'pointer-events-none'}`} style={{ left: at.left, top: at.top }}>
      <Presence show={open} kind="pop" from={at.side === 'below' ? 'up' : 'down'} className={ORIGIN[at.side][align]}>
        <div
          ref={surface}
          id={id}
          role={role}
          aria-label={label}
          aria-modal={trap ? true : undefined}
          className={`bg-raised-2 shadow-pop ${className}`}
          onKeyDown={keyDown}
          onBlur={(e) => {
            const next = e.relatedTarget as Node | null
            if (trap || !next || e.currentTarget.contains(next) || anchor.current?.contains(next)) return
            onClose()
          }}
        >
          {children}
        </div>
      </Presence>
    </div>,
    document.body,
  )
}
