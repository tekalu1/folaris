import type { LineName } from '../../lib/clip-lines'
import { useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { valueAt } from '@shared/keyframes'
import type { ClipKey } from '@shared/types'
import { fromFrac, KEY_STEP, moveKey, toFrac, VALUE_STEP } from '../../lib/clip-lines'
import { Button } from './Button'
import { Span } from './Timeline'

export interface LineClip {
  id: string
  from: number
  to: number
  length: number
  keys: readonly ClipKey[]
  base: number
  ringed?: boolean
}

const START = 4
const SAMPLES = 32

interface Grab {
  clip: string
  index: number
  t: number
  v: number
}

export function ValueLine({
  name,
  clips,
  title,
  onKeys,
  onOpen,
}: {
  name: LineName
  clips: readonly LineClip[]
  title: string
  onKeys: (clipId: string, keys: ClipKey[]) => void
  onOpen: (clipId: string) => void
}) {
  const { t } = useTranslation()
  const [grab, setGrab] = useState<Grab | null>(null)

  const start = (e: ReactPointerEvent<HTMLButtonElement>, clip: LineClip, index: number) => {
    const box = e.currentTarget.closest<HTMLElement>('[data-line-clip]')?.getBoundingClientRect()
    const key = clip.keys[index]
    if (e.button > 0 || !box || box.width <= 0 || box.height <= 0 || !key) return
    e.preventDefault()
    e.stopPropagation()
    const x0 = e.clientX
    const y0 = e.clientY
    let moved = false
    let last: Grab = { clip: clip.id, index, t: key.t, v: key.v }
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < START) return
      moved = true
      const t = ((ev.clientX - box.left) / box.width) * clip.length
      const frac = 1 - (ev.clientY - box.top) / box.height
      const next = moveKey(clip.keys, index, { t, v: fromFrac(name, frac) }, name, clip.length)[index]
      last = { clip: clip.id, index, t: next?.t ?? key.t, v: next?.v ?? key.v }
      setGrab(last)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      setGrab(null)
      if (!moved) return onOpen(clip.id)
      onKeys(clip.id, moveKey(clip.keys, index, last, name, clip.length))
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const press = (e: KeyboardEvent<HTMLButtonElement>, clip: LineClip, index: number) => {
    const key = clip.keys[index]
    if (!key) return
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      return onKeys(
        clip.id,
        clip.keys.filter((_, i) => i !== index),
      )
    }
    const dt = e.key === 'ArrowRight' ? KEY_STEP : e.key === 'ArrowLeft' ? -KEY_STEP : 0
    const dv = e.key === 'ArrowUp' ? VALUE_STEP[name] : e.key === 'ArrowDown' ? -VALUE_STEP[name] : 0
    if (!dt && !dv) return
    e.preventDefault()
    onKeys(clip.id, moveKey(clip.keys, index, { t: key.t + dt, v: key.v + dv }, name, clip.length))
  }

  return (
    <>
      {clips.map((clip) => {
        const held = grab?.clip === clip.id ? grab : null
        const keys = held ? moveKey(clip.keys, held.index, held, name, clip.length) : clip.keys
        const points = Array.from({ length: SAMPLES + 1 }, (_, i) => {
          const t = (i / SAMPLES) * clip.length
          return `${(i / SAMPLES) * 100},${(1 - toFrac(name, valueAt(keys, clip.base, t))) * 100}`
        }).join(' ')
        return (
          <Span key={clip.id} from={clip.from} to={clip.to}>
            <div data-line-clip="" className="absolute inset-x-0 inset-y-sp-1">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
                <polyline
                  points={points}
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  className={`stroke-[length:var(--sz-ring)] ${clip.ringed ? 'stroke-accent' : 'stroke-ink-3'}`}
                />
              </svg>
              {keys.map((k, i) => (
                <div
                  key={i}
                  className="absolute z-10 -translate-x-1/2 -translate-y-1/2"
                  style={{
                    left: `${clip.length > 0 ? (k.t / clip.length) * 100 : 0}%`,
                    top: `${(1 - toFrac(name, k.v)) * 100}%`,
                  }}
                >
                  <Button variant="key" icon="plus" label={t('studio.lineKey', { name: title, time: k.t.toFixed(1) })} onPointerDown={(e) => start(e, clip, i)} onKeyDown={(e) => press(e, clip, i)} />
                </div>
              ))}
            </div>
          </Span>
        )
      })}
    </>
  )
}
