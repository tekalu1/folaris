import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { BriefAsk, BriefBody, ChatEvent, MarkTarget, MusicTempo } from '@shared/types'
import { MUSIC_TEMPOS } from '@shared/types'
import { briefStyleDone, briefStyleOf } from '@shared/brief-style'
import { LENGTH_CHOICES } from '../../types'
import { headOf, sameSpot, useMarks } from '../../lib/marks'
import { Button } from '../parts/Button'
import { Icon, type IconName } from '../parts/Icon'
import { Markdown } from '../parts/Markdown'
import { Segmented } from '../parts/Segmented'
import { TextField } from '../parts/TextField'
import { Grow } from '../parts/motion/Grow'
import { Presence } from '../parts/motion/Presence'
import { TINT } from '../parts/motion/tint'
import { FormatMenu, type FormatOps } from './FormatMenu'
import { StyleMenu, styleText } from './StyleMenu'
import { MarkNo, Markable } from './Markable'


type TextKey = 'title' | 'audience' | 'angle' | 'tone' | 'look'
type Draft = Record<TextKey, string> & { targetSec: number; mood: string; words: string; tempo: MusicTempo | '' }

const TEXT_KEYS: readonly TextKey[] = ['title', 'audience', 'angle', 'tone', 'look']

function draftOf(brief: BriefBody): Draft {
  return {
    title: brief.title,
    audience: brief.audience ?? '',
    angle: brief.angle ?? '',
    tone: brief.tone ?? '',
    look: brief.look ?? '',
    targetSec: brief.targetSec,
    mood: brief.music?.mood ?? '',
    words: brief.music?.words ?? '',
    tempo: brief.music?.tempo ?? '',
  }
}

function patchOf(brief: BriefBody, draft: Draft): Record<string, unknown> {
  const before = draftOf(brief)
  const patch: Record<string, unknown> = {}
  for (const key of TEXT_KEYS) {
    const next = draft[key].trim()
    if (next === before[key].trim()) continue
    if (!next && key === 'title') continue
    patch[key] = next
  }
  if (draft.targetSec !== before.targetSec) patch.targetSec = draft.targetSec
  const music: Record<string, string> = {}
  if (draft.mood.trim() !== before.mood.trim()) music.mood = draft.mood.trim()
  if (draft.words.trim() !== before.words.trim()) music.words = draft.words.trim()
  if (draft.tempo && draft.tempo !== before.tempo) music.tempo = draft.tempo
  if (Object.keys(music).length > 0) patch.music = music
  return patch
}

function musicLine(brief: BriefBody): string {
  return [brief.music?.mood, brief.music?.words].map((v) => (v ?? '').trim()).filter(Boolean).join('・')
}

function askingOf(events: readonly ChatEvent[], brief: BriefBody): BriefAsk | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i]
    if (e.type === 'user') return null
    if (e.type === 'tool' && e.show?.brief) {
      const field = e.show.brief
      return (brief[field] ?? '').trim() ? null : field
    }
  }
  return null
}

interface BriefDocProps {
  projectId: string
  brief?: BriefBody
  events: readonly ChatEvent[]
  narrow: boolean
  onSave: (patch: Record<string, unknown>) => void
  formatOps: FormatOps
}

export function BriefDoc({ brief, events, narrow, onSave, formatOps }: BriefDocProps) {
  const { t } = useTranslation()
  const board = useMarks()
  const [draft, setDraft] = useState<Draft | null>(null)
  if (!brief) return null

  const editing = draft !== null
  const asking = editing ? null : askingOf(events, brief)
  const style = briefStyleOf(brief)
  const decided = [brief.audience, brief.tone, brief.look].filter((v) => (v ?? '').trim()).length + 2 + (style && briefStyleDone(style) ? 1 : 0)
  const total = brief.kind === 'studio' ? 5 : 6
  const item = (itemId: string): MarkTarget => ({ kind: 'item', doc: 'brief', itemId })
  const kv = (name: string, value: string) => t('mark.kv', { name, value: headOf(value) || t('mark.empty') })
  const set = (key: keyof Draft) => (value: string | number) => setDraft((d) => (d ? { ...d, [key]: value } : d))
  const save = () => {
    if (!draft) return
    const patch = patchOf(brief, draft)
    if (Object.keys(patch).length > 0) onSave(patch)
    setDraft(null)
  }

  const cols = narrow
    ? 'grid-cols-[calc(var(--sz-kv-l)-var(--sp-4))_minmax(0,1fr)_auto] gap-sp-1 px-sp-1'
    : 'grid-cols-[var(--sz-kv-l)_minmax(0,1fr)_auto] gap-sp-2 px-sp-2'
  const tint = (itemId: string, asked: boolean) => (asked && !board?.find((target) => sameSpot(target, item(itemId))) ? 'bg-hover' : '')
  const label = (icon: IconName, text: string) => (
    <span className="flex min-w-0 items-center gap-sp-1 text-12 leading-snug whitespace-nowrap text-ink-3">
      <MarkNo />
      <Icon name={icon} size="xs" className="flex-none" />
      <span>{text}</span>
    </span>
  )
  const askTag = (asked: boolean) => (
    <Presence show={asked} kind="fade">
      <span className="flex items-center gap-sp-1 text-11 whitespace-nowrap text-ai">
        <Icon name="sparkle" size="xs" />
        {narrow ? null : <span>{t('planDocs.brief.asking')}</span>}
      </span>
    </Presence>
  )
  const read = (value: string | undefined) =>
    (value ?? '').trim() ? <Markdown text={value ?? ''} size="lg" /> : <span className="text-14 text-ink-3">{t('planDocs.brief.undecided')}</span>

  const row = (key: string, icon: IconName, name: string, value: string, body: ReactNode, asked = false) => (
    <Markable key={key} target={item(key)} label={kv(name, value)} className={`grid min-h-btn items-center rounded-md ${cols} ${tint(key, asked)} ${TINT}`}>
      {label(icon, name)}
      <div className="min-w-0 py-sp-1">{body}</div>
      {askTag(asked)}
    </Markable>
  )
  const textRow = (key: TextKey, icon: IconName, name: string) =>
    row(
      key,
      icon,
      name,
      draft ? draft[key] : (brief[key] ?? ''),
      draft ? <TextField bare label={name} value={draft[key]} onChange={set(key)} placeholder={t('planDocs.brief.undecided')} className="w-full" /> : read(brief[key]),
      asking === key,
    )

  const lengthName = t('mark.name.length')
  const kind = t(`works.kind.${brief.kind === 'studio' ? 'studio' : 'short'}`)
  const format = brief.format ?? '9:16'
  const musicName = t('planDocs.brief.row.music')
  const tempoName = t('planDocs.brief.tempo.label')
  // i18n-dynamic: planDocs.brief.tempo.
  const tempoText = (v: MusicTempo) => t(`planDocs.brief.tempo.${v}`)
  const music = draft ? [draft.mood, draft.words].map((v) => v.trim()).filter(Boolean).join('・') : musicLine(brief)
  return (
    <>
      <div className="flex min-h-btn-sm items-center gap-sp-2 px-sp-2">
        <span className="min-w-0 text-12 whitespace-nowrap text-ink-3 tabular-nums">{t('planDocs.brief.decided', { n: decided, total })}</span>
        <span className="flex-1" />
        <Button icon="pencil" size="sm" label={t('planDocs.brief.edit')} pressed={editing} onClick={() => (editing ? setDraft(null) : setDraft(draftOf(brief)))} />
      </div>
      <Grow>
        <div className="flex flex-col gap-sp-0">
          <Presence show={editing}>{draft ? textRow('title', 'tag', t('mark.name.title')) : null}</Presence>
          {style
            ? row('style', 'steps', t('planDocs.brief.row.style'), styleText(style, t), (
                <StyleMenu value={style} onPick={(next) => onSave({ style: next })} />
              ))
            : null}
          {textRow('audience', 'account', t('planDocs.brief.row.audience'))}
          {row(
            'targetSec',
            'clock',
            lengthName,
            t('mark.seconds', { sec: draft ? draft.targetSec : brief.targetSec }),
            draft ? (
              <Segmented
                fill
                label={lengthName}
                items={LENGTH_CHOICES.map((sec) => ({ value: String(sec), icon: 'clock' as const, text: t('mark.seconds', { sec }) }))}
                value={String(draft.targetSec)}
                onChange={(v) => set('targetSec')(Number(v))}
              />
            ) : (
              <span className="text-14">{t('mark.seconds', { sec: brief.targetSec })}</span>
            ),
          )}
          {textRow('tone', 'mic', t('planDocs.brief.row.tone'))}
          {textRow('look', 'swatch', t('planDocs.brief.row.look'))}
          {row('kind', 'studio', t('planDocs.brief.row.kind'), kind, <span className="text-14">{kind}</span>)}
          {row('format', 'layout', t('planDocs.brief.row.format'), format, <FormatMenu {...formatOps} format={format} look="row" align="start" />)}
          {row(
            'music',
            'music',
            musicName,
            [music, brief.music?.tempo ? tempoText(brief.music.tempo) : ''].filter(Boolean).join('・'),
            draft ? (
              <div className="flex flex-col gap-sp-1">
                <TextField bare label={musicName} value={draft.mood} onChange={set('mood')} placeholder={t('planDocs.brief.music.mood')} className="w-full" />
                <TextField bare label={t('planDocs.brief.music.words')} value={draft.words} onChange={set('words')} placeholder={t('planDocs.brief.music.words')} className="w-full" />
                <Segmented
                  fill
                  label={tempoName}
                  items={MUSIC_TEMPOS.map((v) => ({ value: v, icon: 'music' as const, text: tempoText(v) }))}
                  value={draft.tempo}
                  onChange={(v) => set('tempo')(v)}
                />
              </div>
            ) : music || brief.music?.tempo ? (
              <span className="flex flex-wrap items-center gap-x-sp-2 text-14">
                {music ? <span>{music}</span> : null}
                {brief.music?.tempo ? <span className="text-ink-3">{tempoText(brief.music.tempo)}</span> : null}
              </span>
            ) : (
              <span className="text-14 text-ink-3">{t('planDocs.brief.music.auto')}</span>
            ),
          )}
          <Presence show={editing || Boolean(brief.angle?.trim())}>{textRow('angle', 'bulb', t('planDocs.brief.row.angle'))}</Presence>
        </div>
      </Grow>
      <Presence show={editing}>
        <div className="flex justify-end gap-sp-2">
          <Button icon="close" size="sm" tone="ghost" onClick={() => setDraft(null)}>
            {t('planDocs.brief.cancel')}
          </Button>
          <Button icon="check" size="sm" tone="primary" onClick={save}>
            {t('planDocs.brief.save')}
          </Button>
        </div>
      </Presence>
    </>
  )
}
