import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { pct, type MarkSpot } from '../../lib/marks'
import { Icon } from '../parts/Icon'
import { MarkArea, Pin } from '../parts/Pin'
import { Presence } from '../parts/motion/Presence'

interface MarkLayerProps {
  marking: boolean
  marks: readonly { key: string; n: number; spot: MarkSpot; on: boolean; frame?: Required<MarkSpot> }[]
  onPlace: (spot: MarkSpot) => void
  compact?: boolean
}

const DRAG_START = 6
const AREA_MIN = 12

const pinX = (v: number) => `clamp(calc(var(--sz-pin) / 2), ${pct(v)}, calc(100% - var(--sz-pin) / 2))`
const pinY = (v: number) => `clamp(calc(var(--sz-pin) * 1.3), ${pct(v)}, 100%)`

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

interface Drag {
  id: number
  x0: number
  y0: number
  moved: boolean
  box: { x: number; y: number; w: number; h: number } | null
}

export function MarkLayer({ marking, marks, onPlace, compact = false }: MarkLayerProps) {
  const { t } = useTranslation()
  const drag = useRef<Drag | null>(null)
  const [box, setBox] = useState<Drag['box']>(null)
  const seen = useRef<ReadonlySet<string>>(new Set())
  const fresh = new Set(marks.filter((m) => m.on && !seen.current.has(m.key)).map((m) => m.key))
  useEffect(() => {
    seen.current = new Set(marks.map((m) => m.key))
  })

  const at = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { px: e.clientX - r.left, py: e.clientY - r.top, w: Math.max(1, r.width), h: Math.max(1, r.height) }
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!marking || e.button > 0) return
    e.preventDefault()
    e.stopPropagation()
    const p = at(e)
    drag.current = { id: e.pointerId, x0: p.px, y0: p.py, moved: false, box: null }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const p = at(e)
    if (!d.moved && Math.hypot(p.px - d.x0, p.py - d.y0) > DRAG_START) d.moved = true
    if (!d.moved) return
    const left = Math.min(d.x0, p.px)
    const top = Math.min(d.y0, p.py)
    d.box = { x: clamp01(left / p.w), y: clamp01(top / p.h), w: Math.abs(p.px - d.x0) / p.w, h: Math.abs(p.py - d.y0) / p.h }
    setBox(d.box)
  }

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    setBox(null)
    const p = at(e)
    if (!d.moved) {
      onPlace({ x: clamp01(d.x0 / p.w), y: clamp01(d.y0 / p.h) })
      return
    }
    const wPx = Math.abs(p.px - d.x0)
    const hPx = Math.abs(p.py - d.y0)
    if (wPx < AREA_MIN || hPx < AREA_MIN) return
    const x = clamp01(Math.min(d.x0, p.px) / p.w)
    const y = clamp01(Math.min(d.y0, p.py) / p.h)
    onPlace({ x, y, w: Math.min(1 - x, wPx / p.w), h: Math.min(1 - y, hPx / p.h) })
  }

  const onPointerCancel = () => {
    drag.current = null
    setBox(null)
  }

  return (
    <div
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      className={`absolute inset-0 rounded-[inherit] ${marking ? 'cursor-crosshair touch-none' : 'pointer-events-none'}`}
    >
      {marks.map(({ key, n, spot, on, frame }) => (
        <Presence key={key} show={on} appear kind="fade" className="pointer-events-none absolute inset-0">
          {frame ? (
            <>

              <MarkArea x={pct(frame.x)} y={pct(frame.y)} w={pct(frame.w)} h={pct(frame.h)} />
              <Pin n={n} drop={fresh.has(key)} x={pinX(spot.x)} y={pinY(spot.y)} />
            </>
          ) : spot.w !== undefined && spot.h !== undefined ? (
            <>
              <MarkArea x={pct(spot.x)} y={pct(spot.y)} w={pct(spot.w)} h={pct(spot.h)} />
              <Pin n={n} drop={fresh.has(key)} x={pinX(spot.x + spot.w)} y={pinY(spot.y)} />
            </>
          ) : (
            <Pin n={n} drop={fresh.has(key)} x={pinX(spot.x)} y={pinY(spot.y)} />
          )}
        </Presence>
      ))}
      {box ? <MarkArea x={pct(box.x)} y={pct(box.y)} w={pct(box.w)} h={pct(box.h)} /> : null}
      <Presence show={marking} kind="fade" className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_var(--sz-ring)_var(--c-accent)]">
        {null}
      </Presence>
      <Presence
        show={marking}
        kind="pop"
        className={`pointer-events-none absolute flex items-center gap-sp-1 rounded-pill bg-accent font-med text-on-accent ${compact ? 'top-sp-2 left-sp-2 h-badge pr-sp-2 pl-sp-1 text-11' : 'top-sp-3 left-sp-3 h-btn-sm pr-sp-3 pl-sp-2 text-12'}`}
      >
        <Icon name="pin" size="xs" />
        <span>{t('mark.mode')}</span>
      </Presence>
    </div>
  )
}
