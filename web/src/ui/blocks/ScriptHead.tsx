import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Voice } from '@shared/types'
import { musicLine, toggleWord } from '../../lib/script-rows'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { Pill } from '../parts/Pill'
import { Popover } from '../parts/Popover'
import { TextField } from '../parts/TextField'
import { VoFace } from './track-editor/VoFace'

interface ScriptHeadProps {
  voices: readonly Voice[]
  voice: { id?: string; speed: number; gainDb: number }
  voiceName: string
  music?: { mood?: string; words?: string }
  onVoice: (patch: { voiceId?: string; speed?: number; gainDb?: number }) => void
  onVoiceSettle: () => void
  onSample: (voiceId: string, speed: number) => Promise<string | null>
  onMusic: (mood: string) => void
}

export function ScriptHead({ voices, voice, voiceName, music, onVoice, onVoiceSettle, onSample, onMusic }: ScriptHeadProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<'voice' | 'music' | null>(null)
  const voiceAnchor = useRef<HTMLButtonElement>(null)
  const musicAnchor = useRef<HTMLButtonElement>(null)
  const voiceId = useId()
  const musicId = useId()

  const close = () => {
    if (open === 'voice') onVoiceSettle()
    setOpen(null)
  }
  const toggle = (which: 'voice' | 'music') => {
    if (open === which) return close()
    if (open === 'voice') onVoiceSettle()
    setOpen(which)
  }

  const mood = music?.mood ?? ''
  const [draft, setDraft] = useState(mood)
  useEffect(() => setDraft(mood), [mood, open])
  const commitMood = (value: string) => {
    const next = value.trim()
    if (next !== mood.trim()) onMusic(next)
  }
  const join = t('planDocs.script.moodJoin')
  const line = musicLine(music)
  const moods = [
    t('planDocs.script.moodBright'),
    t('planDocs.script.moodCalm'),
    t('planDocs.script.moodComic'),
    t('planDocs.script.moodUkulele'),
    t('planDocs.script.moodPiano'),
    t('planDocs.script.moodRain'),
  ]

  return (
    <div className="flex flex-wrap items-center gap-sp-1 px-sp-2">
      <Button
        ref={voiceAnchor}
        icon="mic"
        variant="menu"
        lead={<></>}
        tip={t('planDocs.script.headVoice', { name: voiceName, speed: voice.speed })}
        popup="dialog"
        expanded={open === 'voice'}
        controls={open === 'voice' ? voiceId : undefined}
        className="max-w-full"
        onClick={() => toggle('voice')}
      >
        <span className="flex min-w-0 items-center gap-sp-1">
          <Icon name="mic" size="sm" />
          <span className="min-w-0 break-words">{voiceName}</span>
          <span className="text-ink-3 tabular-nums">{t('pencil.speedValue', { n: voice.speed })}</span>
        </span>
      </Button>
      <Popover
        open={open === 'voice'}
        onClose={close}
        anchor={voiceAnchor}
        side="below"
        align="start"
        role="dialog"
        label={t('planDocs.script.headVoice', { name: voiceName, speed: voice.speed })}
        id={voiceId}
        trap
        className="flex max-h-[70vh] w-new-w max-w-[calc(100vw-var(--sp-4)*2)] flex-col gap-sp-2 overflow-y-auto rounded-xl p-sp-3"
      >
        <VoFace voices={voices} voice={voice} onVoice={onVoice} onSample={onSample} />
      </Popover>
      <Button
        ref={musicAnchor}
        icon="music"
        variant="menu"
        lead={<></>}
        tip={t('planDocs.script.headMusic')}
        popup="dialog"
        expanded={open === 'music'}
        controls={open === 'music' ? musicId : undefined}
        className="max-w-full"
        onClick={() => toggle('music')}
      >
        <span className="flex min-w-0 items-center gap-sp-1">
          <Icon name="music" size="sm" />
          <span className={`min-w-0 break-words ${line ? '' : 'text-ink-3'}`}>{line || t('planDocs.script.musicNone')}</span>
        </span>
      </Button>
      <Popover
        open={open === 'music'}
        onClose={() => {
          commitMood(draft)
          close()
        }}
        anchor={musicAnchor}
        side="below"
        align="start"
        role="dialog"
        label={t('planDocs.script.musicTitle')}
        id={musicId}
        trap
        className="flex w-new-w max-w-[calc(100vw-var(--sp-4)*2)] flex-col gap-sp-2 rounded-xl p-sp-3"
      >
        <TextField
          label={t('planDocs.script.musicMood')}
          value={draft}
          onChange={setDraft}
          onBlur={() => commitMood(draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitMood(draft)
          }}
          placeholder={t('planDocs.script.musicMood')}
          maxLength={60}
        />
        <div role="group" aria-label={t('planDocs.script.moods')} className="flex flex-wrap gap-sp-1">
          {moods.map((word) => (
            <Pill
              key={word}
              icon="music"
              state={draft.includes(word) ? 'on' : 'off'}
              onClick={() => {
                const next = toggleWord(draft, word, join)
                setDraft(next)
                commitMood(next)
              }}
            >
              {word}
            </Pill>
          ))}
        </div>
      </Popover>
    </div>
  )
}
