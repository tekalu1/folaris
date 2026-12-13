import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { VOICE_GAIN, VOICE_SPEED, voiceGainDb } from '@shared/style'
import type { Voice } from '@shared/types'
import { stop as stopPreview, toggle as togglePreview, usePreview } from '../../../lib/track-player'
import { Icon } from '../../parts/Icon'
import { Range } from '../../parts/Range'
import { Segmented } from '../../parts/Segmented'
import { TextField } from '../../parts/TextField'
import { VoiceRow } from '../../parts/VoiceRow'
import { LAB, type BodyProps } from './common'

const SEND_MS = 160

function VoiceChoice({
  voice,
  checked,
  speed,
  onPick,
  onSample,
  onKeyDown,
}: {
  voice: Voice
  checked: boolean
  speed: number
  onPick: () => void
  onSample: (voiceId: string, speed: number) => Promise<string | null>
  onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void
}) {
  const key = `sample:${voice.id}`
  const { playing } = usePreview(key)
  const [waiting, setWaiting] = useState(false)
  const listen = async () => {
    if (playing) return stopPreview()
    setWaiting(true)
    const url = await onSample(voice.id, speed)
    setWaiting(false)
    if (url) togglePreview(key, url)
  }
  return (
    <VoiceRow
      name={voice.name}
      description={voice.description}
      checked={checked}
      playing={playing || waiting}
      onPick={onPick}
      onListen={() => void listen()}
      onKeyDown={onKeyDown}
      tabIndex={checked ? 0 : -1}
    />
  )
}

export function VoiceChoices({
  voices,
  value,
  speed,
  same,
  label,
  onPick,
  onSample,
}: {
  voices: readonly Voice[]
  value: string
  speed: number
  same?: string
  label: string
  onPick: (voiceId: string) => void
  onSample: (voiceId: string, speed: number) => Promise<string | null>
}) {
  const { t } = useTranslation()
  const cache = useRef(new Map<string, string>())
  const sample = async (voiceId: string, rate: number) => {
    const k = `${voiceId}:${rate}`
    const hit = cache.current.get(k)
    if (hit) return hit
    const url = await onSample(voiceId, rate)
    if (url) cache.current.set(k, url)
    return url
  }
  const ids = [...(same !== undefined ? [''] : []), ...voices.map((v) => v.id)]
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const j = (i + (e.key === 'ArrowDown' ? 1 : ids.length - 1)) % ids.length
    const next = ids[j]
    if (next === undefined) return
    onPick(next)
    const radios = e.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
    radios?.[j]?.focus()
  }
  const offset = same !== undefined ? 1 : 0
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col">
      {same !== undefined && (
        <VoiceRow name={t('pencil.sameVoice')} description={same} checked={value === ''} playing={false} onPick={() => value !== '' && onPick('')} onKeyDown={(e) => move(e, 0)} tabIndex={value === '' ? 0 : -1} />
      )}
      {voices.map((v, i) => (
        <VoiceChoice
          key={v.id}
          voice={v}
          checked={v.id === value}
          speed={speed}
          onPick={() => v.id !== value && onPick(v.id)}
          onSample={sample}
          onKeyDown={(e) => move(e, i + offset)}
        />
      ))}
    </div>
  )
}

const read = (text: string): number | null => {
  const n = Number(text.trim())
  return text.trim() !== '' && Number.isFinite(n) ? n : null
}

export function VolumeRow({ value, throttle, onChange }: { value: number; throttle?: boolean; onChange: (db: number) => void }) {
  const { t } = useTranslation()
  const label = t('pencil.volume')
  const [live, setLive] = useState<number | null>(null)
  const [text, setText] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef(live)
  latest.current = live
  const send = useRef(onChange)
  send.current = onChange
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
  const now = live ?? value
  const drag = (n: number) => {
    const v = voiceGainDb(n)
    setLive(v)
    if (timer.current) clearTimeout(timer.current)
    if (!throttle) return send.current(v)
    timer.current = setTimeout(() => {
      timer.current = null
      send.current(v)
    }, SEND_MS)
  }
  const commit = () => {
    const n = read(text ?? '')
    setText(null)
    if (n !== null && voiceGainDb(n) !== value) {
      setLive(voiceGainDb(n))
      send.current(voiceGainDb(n))
    }
  }
  return (
    <div className="flex items-center gap-sp-2">
      <span className="w-[5em] flex-none text-12 text-ink-3">{label}</span>
      <Range label={label} value={now} min={VOICE_GAIN.min} max={VOICE_GAIN.max} step={VOICE_GAIN.step} valueText={`${now}dB`} onChange={drag} />
      <TextField
        label={label}
        inputMode="decimal"
        suffix="dB"
        className="w-[7em] flex-none"
        value={text ?? String(now)}
        onChange={setText}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setText(null)
        }}
      />
    </div>
  )
}

export function VoFace({ voices, voice, onVoice, onSample }: Pick<BodyProps, 'voices' | 'voice' | 'onVoice' | 'onSample'>) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-sp-2">
      <VoiceChoices
        voices={voices}
        value={voice.id ?? voices[0]?.id ?? ''}
        speed={voice.speed}
        label={t('pencil.voices')}
        onPick={(voiceId) => onVoice({ voiceId })}
        onSample={onSample}
      />
      <div className={LAB}>
        <Icon name="speed" size="xs" />
        <span>{t('pencil.speed')}</span>
      </div>
      <div className="flex">
        <Segmented
          label={t('pencil.speedLabel')}
          items={VOICE_SPEED.choices.map((n) => ({ value: String(n), text: t('pencil.speedValue', { n }) }))}
          value={String(voice.speed)}
          onChange={(v) => onVoice({ speed: Number(v) })}
        />
      </div>
      <VolumeRow throttle value={voice.gainDb} onChange={(gainDb) => onVoice({ gainDb })} />
    </div>
  )
}
