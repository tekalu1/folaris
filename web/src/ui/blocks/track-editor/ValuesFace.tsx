import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Clip, TimelineClip, Track } from '@shared/types'
import { type ValueChange, type LineName, LINE_RANGE, keyIndexAt, lineNamesOf, relSec, setValue, toggleKey, valueOfClip, VALUE_STEP } from '../../../lib/clip-lines'
import { usePlayhead, type Playhead } from '../../../lib/playhead'
import { Button } from '../../parts/Button'
import { Range } from '../../parts/Range'
import { TextField } from '../../parts/TextField'
import { LAB } from './common'

// i18n-dynamic: studio.line.

const factor = (name: LineName) => ['x', 'y', 'w', 'opacity'].includes(name) ? 100 : 1
const shown = (name: LineName, v: number) => Math.round(v * factor(name) * 100) / 100
const unshown = (name: LineName, n: number) => n / factor(name)

const read = (text: string): number | null => {
  const n = Number(text.trim())
  return text.trim() !== '' && Number.isFinite(n) ? n : null
}

const SEND_MS = 160

interface ValueProps {
  clip: Clip & Partial<TimelineClip>
  total: number
  fps: number
  playhead: Playhead
  onChange: (change: ValueChange) => void
}

export function ValueRow({ name, clip, total, fps, playhead, onChange }: ValueProps & { name: LineName }) {
  const nowSec = usePlayhead(playhead, p => Math.round((p.frame / fps) * 10) / 10)
  const inside = nowSec >= clip.fromSec && nowSec <= (clip.toSec ?? total)
  const rel = relSec(clip, total, nowSec)
  const { t } = useTranslation()
  const keys = clip.keys?.[name]
  const value = valueOfClip(clip, name, rel)
  const [live, setLive] = useState<number | null>(null)
  const [text, setText] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef(live)
  latest.current = live
  const send = useRef<(v: number) => void>(() => {})
  send.current = (v) => onChange(setValue(clip, name, v, rel))
  useEffect(() => {
    if (live !== null && Math.abs(live - value) < 1e-6) setLive(null)
  }, [live, value])
  useEffect(
    () => () => {
      if (timer.current && latest.current !== null) send.current(latest.current)
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  const range = LINE_RANGE[name]
  const now = live ?? value
  const unit = name === 'gainDb' ? 'dB' : name === 'rot' ? '°' : VALUE_STEP[name] === 0.1 ? t('studio.valuesSec') : '%'
  const label = t(`studio.line.${name}`)
  const drag = (n: number) => {
    const v = unshown(name, n)
    setLive(v)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      send.current(v)
    }, SEND_MS)
  }
  const commit = () => {
    const n = read(text ?? '')
    setText(null)
    if (n !== null && Math.abs(unshown(name, n) - value) > 1e-6) {
      setLive(Math.min(range.max, Math.max(range.min, unshown(name, n))))
      send.current(unshown(name, n))
    }
  }
  const on = keyIndexAt(keys, rel) >= 0

  return (
    <div className="flex items-center gap-sp-2">
      <span className="w-[5em] flex-none text-12 text-ink-3">{label}</span>
      <Range
        label={label}
        value={shown(name, now)}
        min={shown(name, range.min)}
        max={shown(name, range.max)}
        step={VALUE_STEP[name] * factor(name)}
        valueText={`${shown(name, now)}${unit}`}
        onChange={drag}
      />
      <TextField
        label={label}
        inputMode="decimal"
        suffix={unit}
        className="w-[7em] flex-none"
        value={text ?? String(shown(name, now))}
        onChange={setText}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setText(null)
        }}
      />
      <Button
        variant="key"
        icon="plus"
        label={on ? t('studio.keyDrop', { name: label }) : t('studio.keyPut', { name: label })}
        pressed={on}
        disabled={!inside}
        onClick={() => onChange({ keys: { [name]: toggleKey(keys, rel, value) } })}
      />
    </div>
  )
}

export function SecField({ label, value, onCommit }: { label: string; value: number; onCommit: (sec: number) => void }) {
  const { t } = useTranslation()
  const [text, setText] = useState<string | null>(null)
  const commit = () => {
    const n = read(text ?? '')
    setText(null)
    if (n !== null && n !== value) onCommit(n)
  }
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-sp-1">
      <span className="text-12 text-ink-3">{label}</span>
      <TextField
        label={label}
        inputMode="decimal"
        suffix={t('studio.valuesSec')}
        value={text ?? String(Math.round(value * 10) / 10)}
        onChange={setText}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setText(null)
        }}
      />
    </label>
  )
}

export function ValuesFace({ track, ...props }: ValueProps & { track: Track }) {
  const { clip, total, onChange } = props
  const { t } = useTranslation()
  const start = 'origin' in clip && typeof clip.origin === 'number' ? clip.origin : 0
  const end = clip.toSec ?? total
  const GAP = 0.1

  return (
    <section aria-label={t('studio.basic')} className="flex flex-col gap-sp-2">
      <span className={LAB}>{t('studio.basic')}</span>
      <div className="flex gap-sp-2">
        <SecField label={t('studio.clipFrom')} value={clip.fromSec} onCommit={(sec) => onChange({ fromSec: Math.min(Math.max(start, sec), end - GAP) })} />
        <SecField label={t('studio.clipLength')} value={end - clip.fromSec} onCommit={(sec) => onChange({ toSec: Math.min(total, clip.fromSec + Math.max(GAP, sec)) })} />
      </div>
      <div className="flex flex-col gap-sp-2">
        {lineNamesOf(track.kind).map((name) => (
          <ValueRow key={`${clip.id}:${name}`} name={name} {...props} />
        ))}
      </div>
    </section>
  )
}
