import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { Reference } from '@shared/types'
import { clockLabel } from '../../lib/format'
import { layoutScenes, originalAt, placed, toggleFrame, type LayoutEdit, type Part } from '../../lib/reference-layout'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { ReferenceWire } from '../parts/ReferenceWire'
import { Segmented } from '../parts/Segmented'
import { Sheet } from '../parts/Sheet'
import { TextField } from '../parts/TextField'
import { ReferenceReasons } from './ReferenceReasons'
import { ReferencePolicy } from './ReferencePolicy'
import { selectionKeyForScene, type ReferencePolicyInput } from '../../lib/reference-policy'

interface Props {
  targetCount: number
  onPolicies: (list: ReferencePolicyInput[]) => Promise<boolean>
  item: Reference
  narrow: boolean
  file?: string
  onClose: () => void
  onSave: (edit: LayoutEdit) => Promise<boolean>
}

function Comparison({ part, sceneId, item, file, onSave }: Pick<Props, 'item' | 'file' | 'onSave'> & {
  part: Part
  sceneId: string
}) {
  const { t } = useTranslation()
  const [captions, setCaptions] = useState(part.captions)
  const [visuals, setVisuals] = useState(part.visuals)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => { panel.current?.scrollIntoView({ block: 'nearest' }) }, [])
  const { startSec, endSec } = part
  const source = originalAt(item, startSec, file)
  const label = t('references:original') + ' ' + clockLabel(startSec)
  const save = async (reset: boolean) => {
    setSaving(true)
    const ok = await onSave({ sceneId, startSec, endSec, changes: reset ? null : { captions, visuals } })
    setSaving(false)
    setFailed(!ok)
    if (ok && reset) {
      const original = item.analysis?.scenes.find(s => s.id === sceneId)?.estimates
        .find(p => p.startSec === startSec && p.endSec === endSec)
      if (original) {
        setCaptions(original.captions)
        setVisuals(original.visuals)
      }
    }
  }
  const fields = captions.length ? captions : [{ text: '', font: null, outline: null, color: null, box: null }]
  return (
    <div ref={panel} className="flex flex-wrap items-start gap-sp-3 p-sp-2 text-12 text-ink-2">
      <div className="grid w-ref-min grid-cols-2 gap-sp-2 text-center text-11">
        <figure>
          {!source ? <div className="aspect-[9/16]">{t('references:noSource')}</div>
            : source.video ? <video aria-label={label} className="aspect-[9/16] w-full rounded-xs object-contain" controls playsInline src={source.href} />
            : <iframe title={label} className="aspect-[9/16] w-full rounded-xs" allowFullScreen src={source.embed} />}
          {source && <figcaption><a href={source.href} target="_blank" rel="noreferrer">{label}</a></figcaption>}
        </figure>
        <figure>
          <ReferenceWire part={{ ...part, captions, visuals }} empty={t('references:noBox')} />
          <figcaption>{t('references:draft')}</figcaption>
        </figure>
      </div>
      <fieldset disabled={saving} className="flex min-w-ref-min flex-1 flex-col gap-sp-2">
        {fields.map((caption, i) => {
          const update = (patch: Partial<typeof caption>) =>
            setCaptions(fields.map((c, j) => i === j ? { ...c, ...patch } : c))
          const center = caption.box && caption.box.y + caption.box.height / 2
          return <div key={i} className="flex flex-col gap-sp-1">
            <div className="flex items-center gap-sp-2">
              {t('references:caption')}
              <TextField label={t('references:caption')} value={caption.text} className="min-w-0 flex-1"
                onChange={text => update({ text, box: caption.box ?? placed(null, 'bottom') })} />
            </div>
            <div className="flex flex-wrap items-center gap-sp-1">
              {t('references:position')}
              <Segmented fill label={t('references:position')}
                value={center === null ? 'none' : center < 33 ? 'top' : center > 67 ? 'bottom' : 'middle'}
                items={[
                  { value: 'top', text: t('references:top') },
                  { value: 'middle', text: t('references:middle') },
                  { value: 'bottom', text: t('references:bottom') },
                  { value: 'none', text: t('references:noBox') },
                ]}
                onChange={position => update({ box: position === 'none' ? null : placed(caption.box, position) })} />
            </div>
          </div>
        })}
        <div className="flex flex-wrap items-center gap-sp-1">
          {t('references:frames')}
          {(['person', 'diagram'] as const).map(kind => {
            const matches = visuals.flatMap((v, i) => v.kind === kind ? [i] : [])
            const name = kind === 'person' ? t('references:person') : t('references:diagram')
            return (matches.length ? matches : [-1]).map((index, n) =>
              <Button key={kind + index} size="sm" icon={kind === 'person' ? 'account' : 'image'}
                pressed={!!visuals[index]?.box}
                onClick={() => setVisuals(toggleFrame(visuals, kind, name, index))}>
                {name}{matches.length > 1 && n + 1}
              </Button>)
          })}
        </div>
        {failed && <span role="alert" className="text-danger">{t('references:saveError')}</span>}
        <div className="flex flex-wrap justify-between gap-sp-1">
          <Button size="sm" icon="undo" tone="ghost" onClick={() => void save(true)}>{t('references:undo')}</Button>
          <Button size="sm" icon="check" onClick={() => void save(false)}>{t('references:fixed')}</Button>
        </div>
      </fieldset>
    </div>
  )
}

function Details({ part }: { part: Part }) {
  const { t } = useTranslation()
  return <span className="flex min-w-0 flex-col gap-sp-1 break-words py-sp-2 text-12 [&_svg]:inline">
    <span><Icon name="mic" size="xs" /><span className="sr-only">{t('references:voice')}</span> {part.speech || '—'}</span>
    {part.captions.map((c, i) => <span key={i}>
      <Icon name="caption" size="xs" /> {c.text} <span className="text-ink-3">{[c.font, c.color, c.outline].filter(Boolean).join(' · ')}</span>
    </span>)}
    {!part.captions.length && <span><Icon name="caption" size="xs" /> —</span>}
    <span><Icon name="image" size="xs" /><span className="sr-only">{t('references:picture')}</span> {part.visuals.map(v => [v.description, v.motion].filter(Boolean).join(' · ')).join(' / ') || '—'}</span>
    <span><Icon name="music" size="xs" /><span className="sr-only">{t('references:audio')}</span> {[part.music, part.soundEffects].filter(Boolean).join(' · ') || '—'}</span>
    <span className="sr-only">{t('references:compare')}</span>
  </span>
}

export function ReferenceScript({ item, narrow, onClose, file, onSave, targetCount, onPolicies }: Props) {
  const { t } = useTranslation()
  const [selected, select] = useState('')
  const scenes = layoutScenes(item)
  const fixed = scenes.filter(s => s.fixed).length
  const title = t('references:script')
  const [tab, setTab] = useState('script')
  const script = <div className="flex min-w-0 flex-col gap-sp-2 text-12 text-ink">
    <div className="flex flex-wrap items-center gap-sp-2">
      <b>{title}</b>
      <span className="text-ink-3">{t('references:scenes', { n: scenes.length })} · {clockLabel(item.analysis?.durationSec ?? 0)}</span>
      <span role="status" className="ml-auto">{t('references:counts', { draft: scenes.length - fixed, fixed })}</span>
    </div>
    {scenes.map((scene, n) => <section key={scene.id} className="rounded-md bg-well p-sp-1">
      {!scene.parts.length && <div className="flex flex-wrap items-center gap-sp-2 p-sp-2">
        <b>{t('references:scene', { n: n + 1 })}</b>
        <span>{clockLabel(scene.startSec)}–{clockLabel(scene.endSec)}</span>
        <span>{t('references:noBox')}</span>
        <span className="ml-auto">{t('references:draft')}</span>
      </div>}
      {scene.parts.map(part => {
        const key = JSON.stringify([scene.id, part.startSec, part.endSec])
        const active = key === selected
        const source = originalAt(item, part.startSec, file)
        const time = clockLabel(part.startSec) + '–' + clockLabel(part.endSec)
        return <div key={key} className={active ? 'rounded-md bg-raised' : 'group rounded-md hover:bg-raised'}>
          <div className="flex flex-wrap items-center gap-sp-2 px-sp-2 py-sp-1">
            <b>{t('references:scene', { n: n + 1 })}</b>
            {source ? <a href={source.href} target="_blank" rel="noreferrer" className="flex items-center rounded-xs bg-hover px-sp-1 tabular-nums">
              <Icon name="play" size="xs" />{time}
            </a> : time}
            <span className="ml-auto hidden group-hover:block group-focus-within:block">{t('references:compare')}</span>
            <span className="ml-auto flex items-center gap-sp-1 rounded-xs bg-hover px-sp-1 text-11">
              <Icon name={scene.fixed ? 'check' : 'pencil'} size="xs" />
              {scene.fixed ? t('references:fixed') : t('references:draft')}
            </span>
          </div>
          <div className="grid grid-cols-[auto_auto_1fr] gap-sp-2">
            <Button variant="line" icon="eye" expanded={active} onClick={() => select(active ? '' : key)}>
              <span className="w-btn-lg"><ReferenceWire part={part} empty={t('references:noBox')} /></span>
              <Details part={part} />
            </Button>
          </div>
          {active && <Comparison key={JSON.stringify(part)} part={part} sceneId={scene.id} item={item} file={file} onSave={onSave} />}
        </div>
      })}
    </section>)}
  </div>
  const body = <div className="flex min-w-0 flex-col gap-sp-3">
    <Segmented fill role="tab" label={item.title} value={tab} onChange={setTab} items={[
      { value: 'script', text: t('references:scriptTab') },
      { value: 'why', text: t('references:stats') },
      { value: 'policy', text: t('references:policy') },
    ]} />
    {tab === 'why' ? <ReferenceReasons item={item} onScene={id => {
      select(selectionKeyForScene(scenes, id) ?? '')
      setTab('script')
    }} /> : tab === 'policy' ? <ReferencePolicy item={item} targetCount={targetCount} onSave={onPolicies} /> : script}
  </div>
  if (narrow) return createPortal(
    <div className="fixed inset-0 z-50">
      <Sheet open vanish onOpenChange={open => { if (!open) onClose() }} icon="script" label={title}
        title={item.title} openLabel={title} closeLabel={t('references:close')}>{body}</Sheet>
    </div>, document.body)
  return <>
    <div className="flex items-center gap-sp-2 text-13 text-ink">
      <Button icon="back" label={t('references:close')} onClick={onClose} />
      <b className="truncate">{item.title}</b>
    </div>
    {body}
  </>
}
