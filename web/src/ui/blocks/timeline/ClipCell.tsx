import { Button } from '../../parts/Button'
import { useEffect, useRef, useState, type ReactNode, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { clock } from '../../../lib/tracks'
import { useWaveform } from '../../../lib/waveform'
import { Span, Wave } from '../../parts/Timeline'

type Mode = 'move' | 'left' | 'right'
type Range = { from: number; to: number }
type Props = Range & {
  min: number
  max: number
  total: number
  width: number
  compact: boolean
  band?: string
  scene?: string
  selected: boolean
  label: string
  children: ReactNode
  audio?: { url?: string; seed: string }
  onOpen: () => void
  onMenu: (anchor: HTMLElement) => void
  onChange: (range: Range) => void
  onPreview?: (length: number | null) => void
}

export function adjustRange({ from, to, min, max }: Range & { min: number; max: number }, mode: Mode, delta: number) {
  const limit = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n * 10) / 10))
  if (mode === 'left') return { from: limit(from + delta, min, to - 0.5), to }
  if (mode === 'right') return { from, to: limit(to + delta, from + 0.5, max) }
  const start = limit(from + delta, min, max - (to - from))
  return { from: start, to: start + (to - from) }
}

export function ClipCell(props: Props) {
  const { t } = useTranslation()
  const { band, selected, compact, onMenu, audio, children, label, total } = props
  const wave = useWaveform(audio?.url)
  const [draft, setDraft] = useState<(Range & { mode: Mode }) | null>(null)
  const cancel = useRef<(() => void) | null>(null)
  const suppress = useRef(false)
  useEffect(() => () => cancel.current?.(), [])
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !e.isPrimary) return
    const el = e.currentTarget
    const mode = ((e.target as HTMLElement).dataset.edge ?? 'move') as Mode
    suppress.current = false
    const events = new AbortController()
    const options = { signal: events.signal, capture: true }
    let range: Range | undefined
    const finish = () => {
      events.abort()
      clearTimeout(timer)
      cancel.current = null
      setDraft(null)
      if (range) props.onPreview?.(null)
    }
    const abort = () => {
      suppress.current = true
      finish()
    }
    const timer = setTimeout(() => {
      abort()
      onMenu(el)
    }, 480)
    cancel.current = abort
    window.addEventListener('pointermove', ev => {
      if (ev.pointerId !== e.pointerId) return
      const dx = ev.clientX - e.clientX
      if (!range && Math.hypot(dx, ev.clientY - e.clientY) < 4) return
      clearTimeout(timer)
      if (compact || !props.width || (band && mode === 'move')) return abort()
      suppress.current = true
      range = adjustRange(props, mode, dx * total / props.width)
      setDraft({ ...range, mode })
      props.onPreview?.(range.to - range.from)
    }, options)
    window.addEventListener('keydown', ev => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      abort()
    }, options)
    window.addEventListener('pointercancel', abort, options)
    window.addEventListener('blur', abort, options)
    window.addEventListener('pointerup', ev => {
      if (ev.pointerId !== e.pointerId) return
      finish()
      if (range && (range.from !== props.from || range.to !== props.to)) props.onChange(range)
    }, options)
  }
  const { from, to } = draft ?? props
  const active = selected || draft
  const skin = band
    ? active ? 'bg-pri text-on-pri' : 'bg-btn text-ink-2 hover:bg-btn-hi hover:text-ink'
    : active ? 'text-ink after:shadow-[inset_0_0_0_var(--sz-ring)_var(--c-accent)]'
      : 'text-ink-2 hover:text-ink after:shadow-[inset_0_0_0_var(--sz-hair)_var(--c-line)] hover:after:shadow-[inset_0_0_0_var(--sz-hair)_var(--c-line-2)]'
  const edge = 'absolute inset-y-0 w-sp-2 cursor-ew-resize bg-accent opacity-0 group-hover/cell:opacity-100'
  return (
    <Span scene={band} from={from / total} to={to / total} className={draft ? 'z-10 shadow-pop' : ''}>
      <span className="contents" data-owner={props.scene}
        onContextMenu={e => { e.preventDefault(); cancel.current?.(); onMenu(e.currentTarget.querySelector('button') ?? e.currentTarget) }}>
      <Button variant="line" icon="layers" lead={false} tip={label} pressed={!!active}
        className={`group/cell !absolute inset-0 !size-full !flex !min-h-0 !py-0 !text-11 items-center gap-sp-1 overflow-hidden !rounded-xs whitespace-nowrap select-none after:pointer-events-none after:absolute after:inset-0 after:rounded-xs ${skin} ${compact ? 'touch-auto' : 'touch-none'} ${band ? 'cursor-pointer !px-sp-1 font-med' : 'cursor-grab bg-raised-2 px-sp-2 active:cursor-grabbing'}`}
        onPointerDown={down}
        onClick={e => { if (!e.detail || !suppress.current) props.onOpen() }}
        onKeyDown={e => {
          if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
            e.preventDefault()
            onMenu(e.currentTarget)
          }
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
          e.preventDefault()
          e.stopPropagation()
          const next = adjustRange(props, band || e.shiftKey ? 'right' : e.altKey ? 'left' : 'move', e.key === 'ArrowLeft' ? -0.1 : 0.1)
          if (next.from !== from || next.to !== to) props.onChange(next)
        }}>
        <span className="sr-only">{label}</span>
        <span className="contents" aria-hidden="true">
        {children}
        {audio && <Wave peaks={wave?.peaks} seed={audio.seed} className="h-full min-w-0 flex-1 text-ink-4" />}
        {!compact && !band && <span data-edge="left" className={edge + ' left-0'} />}
        {!compact && <span data-edge="right" className={edge + ' right-0'} />}
        </span>
      </Button>
      </span>
      {draft && <span className="pointer-events-none absolute top-0 left-0 rounded-xs bg-pri px-sp-1 text-11 whitespace-nowrap text-on-pri">
        {draft.mode === 'move' ? clock(from) : t('studio.seconds', { n: (to - from).toFixed(1) })}
      </span>}
    </Span>
  )
}
