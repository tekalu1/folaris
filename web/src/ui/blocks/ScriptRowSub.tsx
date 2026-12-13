import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Voice } from '@shared/types'
import { DIRECTION_MAX } from '@shared/length'
import { directionChange, lengthChange, readSec, voiceChange, type SceneChange, type ScriptRow } from '../../lib/script-rows'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { Popover } from '../parts/Popover'
import { Segmented } from '../parts/Segmented'
import { TextField } from '../parts/TextField'
import { VoiceChoices } from './track-editor/VoFace'

const secText = (n: number) => String(Math.round(n * 10) / 10)

interface ScriptRowSubProps {
  row: ScriptRow
  name: string
  voices: readonly Voice[]
  voiceName: string
  speed: number
  onSave: (change: SceneChange) => void
  onSample: (voiceId: string, speed: number) => Promise<string | null>
}

export function ScriptRowSub({ row, name, voices, voiceName, speed, onSave, onSample }: ScriptRowSubProps) {
  const { t } = useTranslation()
  const mute = !row.text.trim()
  const [open, setOpen] = useState<'voice' | 'length' | null>(null)
  const voiceAnchor = useRef<HTMLButtonElement>(null)
  const lengthAnchor = useRef<HTMLButtonElement>(null)
  const voiceId = useId()
  const lengthId = useId()

  const [memo, setMemo] = useState(row.direction ?? '')
  useEffect(() => setMemo(row.direction ?? ''), [row.direction])
  const commitMemo = () => {
    const change = directionChange(row, memo)
    if (Object.keys(change).length > 0) onSave(change)
  }

  const fixed = row.holdSec !== undefined
  const [sec, setSec] = useState(secText(row.holdSec ?? row.seconds))
  useEffect(() => setSec(secText(row.holdSec ?? row.seconds)), [row.holdSec, row.seconds, open])
  const commitSec = () => {
    const n = readSec(sec)
    if (n === null) return setSec(secText(row.holdSec ?? row.seconds))
    const change = lengthChange(row, { fixed: true, sec: n })
    if (Object.keys(change).length > 0) onSave(change)
  }
  const pickLength = (value: 'follow' | 'fix') => {
    const change = lengthChange(row, value === 'fix' ? { fixed: true, sec: Math.round(row.seconds * 10) / 10 } : { fixed: false, sec: 0 })
    if (Object.keys(change).length > 0) onSave(change)
  }

  const voiceLabel = voices.find((v) => v.id === row.voiceId)?.name ?? t('planDocs.script.voiceSame')
  const lengthLabel = fixed ? t('planDocs.script.lengthFixed', { sec: secText(row.holdSec ?? 0) }) : t('planDocs.script.lengthFollow')

  return (
    <div className="flex flex-wrap items-center gap-x-sp-2 gap-y-sp-1">
      <span className="flex min-w-[12em] flex-1 items-center gap-sp-2">
        <Icon name="cam" size="xs" className="flex-none text-ink-3" />
        <TextField
          bare
          label={t('planDocs.script.direction', { name })}
          value={memo}
          onChange={setMemo}
          onBlur={commitMemo}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setMemo(row.direction ?? '')
          }}
          placeholder={t('planDocs.script.directionPlaceholder')}
          maxLength={DIRECTION_MAX}
          className="w-full"
        />
      </span>
      {mute ? null : (
        <>
          <Button
            ref={voiceAnchor}
            icon="mic"
            size="sm"
            variant="tag"
            tip={t('planDocs.script.voiceChip', { name })}
            popup="dialog"
            expanded={open === 'voice'}
            controls={open === 'voice' ? voiceId : undefined}
            onClick={() => setOpen(open === 'voice' ? null : 'voice')}
          >
            {voiceLabel}
          </Button>
          <Popover
            open={open === 'voice'}
            onClose={() => setOpen(null)}
            anchor={voiceAnchor}
            side="below"
            align="start"
            role="dialog"
            label={t('planDocs.script.voiceChip', { name })}
            id={voiceId}
            trap
            className="flex max-h-[70vh] w-pop-w max-w-[calc(100vw-var(--sp-4)*2)] flex-col overflow-y-auto rounded-xl p-sp-2"
          >
            <VoiceChoices
              voices={voices}
              value={row.voiceId ?? ''}
              speed={speed}
              same={voiceName}
              label={t('pencil.sceneVoice')}
              onPick={(id) => {
                const change = voiceChange(row, { voiceId: id, gainDb: row.voiceGainDb ?? 0 })
                if (Object.keys(change).length > 0) onSave(change)
                setOpen(null)
              }}
              onSample={onSample}
            />
          </Popover>
        </>
      )}
      <Button
        ref={lengthAnchor}
        icon="clock"
        size="sm"
        variant="tag"
        tip={t('planDocs.script.lengthChip', { name })}
        popup="dialog"
        expanded={open === 'length'}
        controls={open === 'length' ? lengthId : undefined}
        onClick={() => setOpen(open === 'length' ? null : 'length')}
      >
        {lengthLabel}
      </Button>
      <Popover
        open={open === 'length'}
        onClose={() => {
          if (fixed || mute) commitSec()
          setOpen(null)
        }}
        anchor={lengthAnchor}
        side="below"
        align="start"
        role="dialog"
        label={t('planDocs.script.lengthChip', { name })}
        id={lengthId}
        trap
        className="flex w-pop-w max-w-[calc(100vw-var(--sp-4)*2)] flex-col gap-sp-2 rounded-xl p-sp-3"
      >
        {mute ? null : (
          <Segmented
            label={t('planDocs.script.lengthTitle')}
            items={[
              { value: 'follow', text: t('planDocs.script.lengthFollow') },
              { value: 'fix', text: t('planDocs.script.lengthFix') },
            ]}
            value={fixed ? 'fix' : 'follow'}
            onChange={pickLength}
          />
        )}
        {fixed || mute ? (
          <TextField
            label={t('planDocs.script.lengthSec')}
            inputMode="decimal"
            suffix={t('planDocs.script.lengthUnit')}
            value={sec}
            onChange={setSec}
            onBlur={commitSec}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
        ) : (
          <p className="text-12 text-ink-3 tabular-nums">{t('planDocs.script.lengthNow', { sec: secText(row.seconds) })}</p>
        )}
      </Popover>
    </div>
  )
}
