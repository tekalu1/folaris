import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Presence } from './motion/Presence'

export type Grip = 'move' | 'nw' | 'ne' | 'sw' | 'se'

interface HandleSpot {
  x: number
  y: number
}

export interface HandleDrag {
  grip: Grip
  from: HandleSpot
  to: HandleSpot
  phase: 'move' | 'end' | 'cancel'
}

interface ObjectHandleProps {
  x: number
  y: number
  w: number
  h: number
  grab: { d: string; view: string }
  label: string
  picked: boolean
  onPick: () => void
  onDrag: (drag: HandleDrag) => void
  onKeyDown?: (e: KeyboardEvent<HTMLSpanElement>) => void
  onKeyUp?: (e: KeyboardEvent<HTMLSpanElement>) => void
}

const CORNERS = ['nw', 'ne', 'sw', 'se'] as const

const DRAG_START = 4

const pct = (v: number) => `${(v * 100).toFixed(3)}%`

function cornerLines(lo: number, mid: number, hi: number): [string, string] {
  const near = `clamp(var(--sz-btn-lg) / 2, min(${pct(lo)}, ${pct(mid)} - var(--sz-btn)), 100% - var(--sz-btn-lg) / 2 - 2 * var(--sz-btn))`
  const far = `clamp(${near} + 2 * var(--sz-btn), max(${pct(hi)}, ${pct(mid)} + var(--sz-btn)), 100% - var(--sz-btn-lg) / 2)`
  return [near, far]
}

export function ObjectHandle({ x, y, w, h, grab, label, picked, onPick, onDrag, onKeyDown, onKeyUp }: ObjectHandleProps) {
  const frame = useRef<HTMLDivElement | null>(null)
  const press = useRef<{ id: number; grip: Grip; from: HandleSpot; frame: DOMRect; x0: number; y0: number; moving: boolean } | null>(null)
  const [held, setHeld] = useState(false)

  const spotOf = (e: PointerEvent, rect: DOMRect): HandleSpot => ({ x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height })

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || press.current) return
    const rect = frame.current?.getBoundingClientRect()
    if (!rect || rect.width === 0 || rect.height === 0 || !(e.target instanceof Element)) return
    const grip = (e.target.closest('[data-grip]')?.getAttribute('data-grip') as Grip | null) ?? 'move'
    e.target.setPointerCapture(e.pointerId)
    press.current = { id: e.pointerId, grip, from: spotOf(e, rect), frame: rect, x0: e.clientX, y0: e.clientY, moving: false }
    onPick()
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current
    if (!p || p.id !== e.pointerId) return
    if (!p.moving) {
      if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < DRAG_START) return
      p.moving = true
      setHeld(true)
    }
    onDrag({ grip: p.grip, from: p.from, to: spotOf(e, p.frame), phase: 'move' })
  }
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current
    if (!p || p.id !== e.pointerId) return
    press.current = null
    setHeld(false)
    if (p.moving) onDrag({ grip: p.grip, from: p.from, to: spotOf(e, p.frame), phase: 'end' })
  }
  const cancel = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current
    if (!p || p.id !== e.pointerId) return
    press.current = null
    setHeld(false)
    if (p.moving) onDrag({ grip: p.grip, from: p.from, to: p.from, phase: 'cancel' })
  }

  const [west, east] = cornerLines(x - w / 2, x, x + w / 2)
  const [north, south] = cornerLines(y - h / 2, y, y + h / 2)

  return (
    <div
      ref={frame}
      data-object-handle=""
      className={`pointer-events-none absolute inset-0 touch-none select-none ${picked ? 'z-1' : ''} ${held ? 'cursor-grabbing' : 'cursor-grab'}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
    >
      <span
        tabIndex={0}
        role="group"
        aria-label={label}
        aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight + -"
        className="absolute -translate-1/2 focus-visible:outline-none"
        style={{ left: pct(x), top: pct(y), width: pct(w), height: pct(h) }}
        onFocus={onPick}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
      >

        <span className={`absolute top-1/2 left-1/2 size-full min-h-[var(--sz-btn-lg)] min-w-[var(--sz-btn-lg)] -translate-1/2 ${picked ? 'pointer-events-auto' : ''}`} />
        <svg aria-hidden="true" viewBox={grab.view} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
          <path d={grab.d} fill="none" pointerEvents="fill" />
        </svg>
      </span>
      {CORNERS.map((corner) => (
        <span
          key={corner}
          data-grip={corner}
          className={`absolute size-0 ${corner === 'nw' || corner === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize'}`}
          style={{ left: corner.endsWith('w') ? west : east, top: corner.startsWith('n') ? north : south }}
        >
          <Presence
            show={picked}
            kind="pop"
            className={`absolute top-[calc(var(--sz-btn-lg)/-2)] left-[calc(var(--sz-btn-lg)/-2)] grid size-btn-lg place-items-center ${picked ? 'pointer-events-auto' : ''}`}
          >
            <i aria-hidden="true" className="size-knob rounded-pill bg-on-art shadow-[0_0_0_var(--sz-hair)_var(--art-shade),var(--sh-pin)]" />
          </Presence>
        </span>
      ))}
    </div>
  )
}
