import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { pseudoWave, resample } from '../../lib/waveform'

function frac(v: number): string {
  return `${Math.round(Math.min(1, Math.max(0, v)) * 100000) / 1000}%`
}

export function Span({ from, to, className = '', scene, children }: { from: number; to: number; className?: string; scene?: string; children?: ReactNode }) {
  return (
    <div
      data-scene={scene}
      className={`absolute inset-y-0 ${className}`}
      style={{ left: `calc(${frac(from)} + var(--sz-hair))`, width: `calc(${frac(Math.max(0, to - from))} - 2 * var(--sz-hair))` }}
    >
      {children}
    </div>
  )
}

export function At({ at, nudge = 0, className = '', children }: { at: number; nudge?: number; className?: string; children?: ReactNode }) {
  return (
    <div className={`absolute ${className}`} style={{ left: nudge ? `calc(${frac(at)} + ${nudge} * var(--sz-hair))` : frac(at) }}>
      {children}
    </div>
  )
}

export function SeekArea({
  onSeek,
  onGrab,
  onLetGo,
  panY = false,
  className = '',
  children,
}: {
  onSeek: (frac: number) => void
  onGrab?: () => void
  onLetGo?: () => void
  panY?: boolean
  className?: string
  children?: ReactNode
}) {
  const held = useRef(false)
  const seekAt = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width > 0) onSeek(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)))
  }
  const letGo = (e: PointerEvent<HTMLDivElement>) => {
    if (!held.current) return
    held.current = false
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    onLetGo?.()
  }
  return (
    <div
      className={`${panY ? 'touch-pan-y' : 'touch-none'} select-none ${className}`}
      onPointerDown={(e) => {
        if (e.button > 0 || (e.target as Element).closest('button')) return
        held.current = true
        e.currentTarget.setPointerCapture(e.pointerId)
        onGrab?.()
        seekAt(e)
      }}
      onPointerMove={(e) => {
        if (held.current) seekAt(e)
      }}
      onPointerUp={letGo}
      onPointerCancel={letGo}
    >
      {children}
    </div>
  )
}

export function Scrub({
  label,
  now,
  total,
  valueText,
  onSeek,
  className = '',
  children,
}: {
  label: string
  now: number
  total: number
  valueText: string
  onSeek: (frac: number) => void
  className?: string
  children?: ReactNode
}) {
  const keyStep: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5 }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (total <= 0) return
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? total : e.key in keyStep ? now + keyStep[e.key] : null
    if (to === null) return
    e.preventDefault()
    onSeek(Math.min(1, Math.max(0, to / total)))
  }
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(total)}
      aria-valuenow={Math.round(now)}
      aria-valuetext={valueText}
      className={`relative ${className}`}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  )
}

const BAR_STEP = 6

export function Wave({ peaks, seed, className = '' }: { peaks?: number[]; seed: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [bars, setBars] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setBars(Math.max(1, Math.floor(el.clientWidth / BAR_STEP)))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const list = bars === 0 ? [] : peaks?.length ? resample(peaks, bars) : pseudoWave(bars, seed)
  return (
    <div ref={box} aria-hidden="true" className={`flex items-center justify-between ${className}`}>
      {list.map((v, i) => (
        <i key={i} className="block w-prog flex-none rounded-pill bg-current" style={{ height: frac(0.12 + Math.min(1, v) * 0.72) }} />
      ))}
    </div>
  )
}
