import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AssetsBody, AudioBody, BeatSpec, MarkTarget, ScriptSentence, Voice } from '@shared/types'
import { fileUrl, thumbUrl } from '../../lib/api'
import { clockLabel } from '../../lib/format'
import { headOf } from '../../lib/marks'
import { sceneChange, scriptRows, type ReferenceRows, type SceneChange, type ScriptRow } from '../../lib/script-rows'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { TextArea } from '../parts/TextField'
import { Thumb } from '../parts/Thumb'
import { Grow } from '../parts/motion/Grow'
import { Presence } from '../parts/motion/Presence'
import { TINT } from '../parts/motion/tint'
import { MarkNo, Markable } from './Markable'
import { ScriptHead } from './ScriptHead'
import type { Similarity } from '@shared/reference-similarity'
import { ReferenceComparison } from './ReferenceComparison'
import { ReferenceMarks } from './ReferenceResults'
import { ScriptRowSub } from './ScriptRowSub'

const ART_WIDTH = 96

interface Draft {
  id: string
  text: string
  caption: string
}

interface ScriptDocProps {
  matches?: Map<string, Similarity>
  onRewrite?: (id: string, text: string, n: number) => Promise<void>
  referenceRows?: ReferenceRows
  jump?: { id: string }
  projectId: string
  sentences: readonly ScriptSentence[]
  beats: readonly BeatSpec[]
  split: boolean
  changed?: ReadonlySet<string>
  assets?: AssetsBody
  audio?: AudioBody
  tall: boolean
  narrow: boolean
  onSaveScene: (beatId: string, change: SceneChange) => void
  onSaveSentence: (sentenceId: string, text: string) => void
  voices: readonly Voice[]
  voice: { id?: string; speed: number; gainDb: number }
  voiceName: string
  music?: { mood?: string; words?: string }
  onVoice: (patch: { voiceId?: string; speed?: number; gainDb?: number }) => void
  onVoiceSettle: () => void
  onSample: (voiceId: string, speed: number) => Promise<string | null>
  onMusic: (mood: string) => void
  onAddSilent: () => void
}

export function ScriptDoc({
  referenceRows = [],
  matches,
  onRewrite,
  jump,
  projectId,
  sentences,
  beats,
  split,
  changed,
  assets,
  audio,
  tall,
  narrow,
  onSaveScene,
  onSaveSentence,
  voices,
  voice,
  voiceName,
  music,
  onVoice,
  onVoiceSettle,
  onSample,
  onMusic,
  onAddSilent,
}: ScriptDocProps) {
  const { t } = useTranslation()
  const [comparing, setComparing] = useState<Similarity>()
  const [draft, setDraft] = useState<Draft | null>(null)
  const selected = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (jump) selected.current?.scrollIntoView({ block: 'center' })
  }, [jump])
  const form = useRef<HTMLDivElement | null>(null)
  const openId = draft?.id
  useEffect(() => {
    if (openId) form.current?.querySelector('textarea')?.focus({ preventScroll: true })
  }, [openId])

  const { rows, total } = scriptRows(sentences, beats, split, assets, audio)
  const sec = Math.round(total)
  const meta = split ? t('planDocs.script.scenes', { n: rows.length, sec }) : t('planDocs.script.sentences', { n: rows.length, sec })

  const open = (row: ScriptRow) => setDraft({ id: row.id, text: row.text, caption: row.caption.map((line) => line.text).join('\n') })
  const save = (row: ScriptRow) => {
    if (!draft) return
    if (row.scene) {
      const change = sceneChange(row, draft)
      if (Object.keys(change).length > 0) onSaveScene(row.id, change)
    } else {
      const text = draft.text.trim()
      if (text && text !== row.text.trim()) onSaveSentence(row.id, text)
    }
    setDraft(null)
  }
  const set = (key: 'text' | 'caption') => (value: string) => setDraft((d) => (d ? { ...d, [key]: value } : d))

  const marks = !!changed && changed.size > 0
  let cols = narrow
    ? 'grid-cols-[auto_var(--sz-ps-th-ph)_minmax(0,1fr)_auto] px-sp-1'
    : 'grid-cols-[var(--sz-pl-num)_var(--sz-ps-th)_minmax(0,1fr)_auto_auto] px-sp-2'
  if (marks) {
    cols = narrow
      ? 'grid-cols-[auto_var(--sz-ps-th-ph)_minmax(0,1fr)_auto_auto] px-sp-1'
      : 'grid-cols-[var(--sz-pl-num)_var(--sz-ps-th)_minmax(0,1fr)_auto_auto_auto] px-sp-2'
  }
  const editCols = narrow ? 'grid-cols-[auto_minmax(0,1fr)] px-sp-1' : cols

  const line = (item: ScriptRow, i: number) => {
    const n = i + 1
    const hit = matches?.get(item.id)
    const editing = draft?.id === item.id
    const active = jump?.id === item.id && referenceRows.some(row => row.targets.some(target => target.id === item.id))
    const target: MarkTarget = item.scene ? { kind: 'scene', beatId: item.id, scene: n } : { kind: 'item', doc: 'script', itemId: item.id }
    const said = item.text || item.caption.map((c) => c.text).join(' ')
    const label = item.scene ? t('mark.scene', { n, text: headOf(said) || t('mark.empty') }) : t('mark.sentence', { n, text: headOf(item.text) })
    const name = item.scene ? t('planDocs.script.scene', { n }) : t('planDocs.script.sentence', { n })
    const sub = item.scene ? (
      <div className="pt-sp-1">
        <ScriptRowSub
          row={item}
          name={name}
          voices={voices}
          voiceName={voiceName}
          speed={voice.speed}
          onSave={(change) => onSaveScene(item.id, change)}
          onSample={onSample}
        />
      </div>
    ) : null
    return (
      <Markable
        key={item.id}
        target={target}
        label={label}
        className={`grid gap-sp-2 rounded-md py-sp-2 ${editing ? `items-start bg-sel ${editCols}` : `items-center ${active ? 'bg-sel' : 'hover:bg-hover'} ${cols}`} ${TINT}`}
      >
        <span ref={active ? selected : undefined} aria-current={active || undefined}
          className={`flex items-center justify-end gap-sp-1 text-12 text-ink-3 tabular-nums ${editing ? 'pt-sp-2' : ''}`}>
          <MarkNo />
          {String(n).padStart(2, '0')}
        </span>
        {editing && narrow ? null : (
          <div className={narrow ? 'w-ps-th-ph' : 'w-ps-th'}>
            <Thumb src={item.art ? (item.video ? fileUrl(projectId, item.art) : thumbUrl(projectId, item.art, ART_WIDTH)) : undefined} video={item.video} tall={tall} />
          </div>
        )}
        {editing && draft ? (
          <Presence show appear kind="fade">
            <div ref={form} className="flex min-w-0 flex-col gap-sp-2">
              {item.silent ? null : <TextArea label={t('planDocs.script.narration', { name })} value={draft.text} onChange={set('text')} rows={3} />}
              {item.scene ? (
                <div className="flex items-start gap-sp-2">
                  <Icon name="caption" size="xs" className="mt-sp-3 flex-none text-ink-3" />
                  <TextArea label={t('planDocs.script.caption', { name })} value={draft.caption} onChange={set('caption')} rows={Math.max(1, draft.caption.split('\n').length)} />
                </div>
              ) : null}
              {sub}
              <div className="flex justify-end gap-sp-2">
                <Button icon="close" size="sm" tone="ghost" onClick={() => setDraft(null)}>
                  {t('planDocs.brief.cancel')}
                </Button>
                <Button icon="check" size="sm" tone="primary" onClick={() => save(item)}>
                  {t('planDocs.brief.save')}
                </Button>
              </div>
            </div>
          </Presence>
        ) : (
          <div className="flex min-w-0 flex-col gap-sp-0">
            {item.text ? (
              <span className="text-13 leading-snug break-words">{item.text}</span>
            ) : item.scene ? (
              <span className="text-13 leading-snug text-ink-3">{t('planDocs.script.noNarration')}</span>
            ) : null}
            {item.caption.length > 0 ? (
              <span className="flex min-w-0 items-start gap-sp-1 text-12 leading-snug text-ink-3">
                <Icon name="caption" size="xs" className="mt-sp-0 flex-none" />
                <span className="flex min-w-0 flex-wrap gap-x-sp-1 break-words">
                  {item.caption.map((c, k) => (
                    <span key={k}>{c.text}</span>
                  ))}
                </span>
              </span>
            ) : null}
            <div className="flex flex-wrap items-end gap-sp-1">
              <ReferenceMarks rows={referenceRows} id={item.id} />
              {hit && (
                <Button icon="warn" variant="badge" tone="ghost" expanded={hit === comparing}
                  onClick={() => setComparing(hit === comparing ? undefined : hit)}
                  className="grid-flow-col gap-sp-0 bg-btn px-sp-1! text-warn! hover:bg-btn-hi!">
                  {t('references:similar')}
                </Button>
              )}
            </div>
            {sub}
          </div>
        )}
        {narrow ? null : <span className={`text-11 whitespace-nowrap text-ink-3 tabular-nums ${editing ? 'pt-sp-2' : ''}`}>{clockLabel(item.start)}</span>}
        {marks && !(editing && narrow) ? (
          changed?.has(item.id) ? (
            <span role="img" aria-label={t('remake.changed')} className={`flex text-ai ${editing ? 'pt-sp-2' : ''}`}>
              <Icon name="sparkle" size="xs" />
            </span>
          ) : (
            <span />
          )
        ) : null}
        {editing && narrow ? null : (
          <Button icon="pencil" size="sm" label={t('planDocs.script.edit', { name })} pressed={editing} onClick={() => (editing ? setDraft(null) : open(item))} />
        )}
        {!editing && hit && hit === comparing && (
          <ReferenceComparison hit={hit} close={() => setComparing(undefined)}
            rewrite={!split && onRewrite ? () => onRewrite(item.id, item.text, n) : undefined} />
        )}
      </Markable>
    )
  }

  return (
    <>
      <ScriptHead voices={voices} voice={voice} voiceName={voiceName} music={music} onVoice={onVoice} onVoiceSettle={onVoiceSettle} onSample={onSample} onMusic={onMusic} />
      <div className="flex min-h-btn-sm items-center gap-sp-2 px-sp-2">
        <span className="min-w-0 text-12 whitespace-nowrap text-ink-3 tabular-nums">{meta}</span>
      </div>
      <Grow>
        <div className="flex flex-col gap-sp-1">{rows.map(line)}</div>
      </Grow>
      {split ? (
        <div className="flex px-sp-2">
          <Button icon="plus" size="sm" tone="ghost" onClick={onAddSilent}>
            {t('planDocs.script.addSilent')}
          </Button>
        </div>
      ) : null}
    </>
  )
}
