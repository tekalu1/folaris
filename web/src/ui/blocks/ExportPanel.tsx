import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Format, RenderBody, RenderParts, RunInfo } from '@shared/types'
import { fileUrl, thumbUrl } from '../../lib/api'
import { clockLabel, sizeLabel } from '../../lib/format'
import { Button } from '../parts/Button'
import { Icon, type IconName } from '../parts/Icon'
import { Switch } from '../parts/Switch'
import { Fill } from '../parts/motion/Fill'
import { Presence } from '../parts/motion/Presence'

type Part = keyof RenderParts
const PARTS: { key: Part; icon: IconName }[] = [
  { key: 'captions', icon: 'caption' },
  { key: 'bgm', icon: 'music' },
  { key: 'voice', icon: 'mic' },
]
const ALL: Required<RenderParts> = { captions: true, bgm: true, voice: true }
const QUALITY = '1080p'
const THUMB_ASPECT: Record<Format, string> = {
  '9:16': 'aspect-[9/16]',
  '16:9': 'aspect-[16/9]',
  '1:1': 'aspect-square',
  '4:5': 'aspect-[4/5]',
}
const THUMB_CSS = 60

interface ExportPanelProps {
  projectId: string
  title: string
  seconds: number
  format?: Format
  cover?: string
  render?: RenderBody
  stale: boolean
  unverified: number
  run?: RunInfo
  starting: boolean
  stopping: boolean
  held: boolean
  empty: boolean
  compact: boolean
  onExport: (parts: Required<RenderParts>) => void
  onStop: () => void
}

function shareOf(run?: RunInfo): number {
  const task = [...(run?.tasks ?? [])].reverse().find((x) => x.render)
  const r = task?.render
  if (!r || r.total <= 0) return 0
  return (r.rendered + r.encoded) / (2 * r.total)
}

function fileName(title: string): string {
  const name = title.replace(/[\\/:*?"<>|]+/g, '_').trim()
  return `${name || 'video'}.mp4`
}

function outcomeOf(run: RunInfo | undefined, render: RenderBody | undefined): 'error' | 'cancelled' | undefined {
  if (!run || (run.state !== 'error' && run.state !== 'cancelled')) return undefined
  if (render && (run.finishedAt ?? run.startedAt) < render.renderedAt) return undefined
  return run.state
}

export function ExportPanel(props: ExportPanelProps) {
  const { t } = useTranslation()
  const { projectId, render, run, compact } = props
  const [parts, setParts] = useState<Required<RenderParts>>(render?.parts ?? ALL)
  const [again, setAgain] = useState<string | null>(null)
  const busy = run?.state === 'running' || props.starting
  const outcome = busy ? undefined : outcomeOf(run, render)
  const done = !!render && again !== render.renderedAt && !busy && !outcome
  const doneAtOpen = useRef(done)
  useEffect(() => {
    if (!done) doneAtOpen.current = false
  }, [done])

  const renderedAt = render?.renderedAt
  useEffect(() => {
    if (render) setParts(render.parts ?? ALL)
  }, [renderedAt])

  const labels: Record<Part, [string, string]> = {
    captions: [t('export.captions'), t('export.captionsOn')],
    bgm: [t('export.bgm'), t('export.bgmOn')],
    voice: [t('export.voice'), t('export.voiceOn')],
  }
  const name = fileName(props.title)
  const share = shareOf(run)
  const tasks = run?.tasks ?? []
  const last = tasks[tasks.length - 1]
  const note = !busy ? undefined : last?.queued ? t('export.queued') : !last?.render ? last?.label : undefined

  const save = () => {
    if (!render) return
    const a = document.createElement('a')
    a.href = fileUrl(projectId, render.file)
    a.download = name
    a.rel = 'noopener'
    document.body.append(a)
    a.click()
    a.remove()
  }
  const view = () => {
    if (render) window.open(fileUrl(projectId, render.file), '_blank', 'noopener')
  }

  const row = (icon: IconName, label: string, control: ReactNode) => (
    <div key={icon} className="flex min-h-btn-lg items-center justify-between gap-sp-2">
      <span className="flex items-center gap-sp-2 text-13 whitespace-nowrap text-ink-2">
        <Icon name={icon} size="sm" />
        <span>{label}</span>
      </span>
      {control}
    </div>
  )
  const value = (text: string) => <span className="text-13 whitespace-nowrap text-ink tabular-nums">{text}</span>

  const foot = busy ? (
    <div className="flex flex-col gap-sp-2">
      <div className="flex items-center gap-sp-2">
        <div className="relative flex h-btn-lg min-w-0 flex-1 items-center justify-center gap-sp-2 overflow-hidden rounded-md bg-pri pr-sp-5 pl-sp-4 text-14 font-med whitespace-nowrap text-on-pri">
          <Fill cover share={share} label={t('export.progress')} />
          <Icon name="export" size="sm" className="relative" />
          <span className="relative">{t('export.busy')}</span>
          <span className="relative text-12 tabular-nums">{`${Math.round(share * 100)}%`}</span>
        </div>
        <Button icon="close" size="lg" label={t('export.stop')} disabled={props.stopping || props.starting} onClick={props.onStop} />
      </div>
      {note ? (
        <p role="status" className="text-12 text-ink-3">
          {note}
        </p>
      ) : null}
    </div>
  ) : (
    <div className="flex flex-col gap-sp-2">
      {outcome ? (
        <p role={outcome === 'error' ? 'alert' : 'status'} className={`text-13 ${outcome === 'error' ? 'text-danger' : 'text-ink-2'}`}>
          {outcome === 'error' ? (run?.error ?? t('export.failed')) : t('export.stopped')}
        </p>
      ) : null}
      {props.empty ? <p className="text-12 text-ink-3">{t('export.noScenes')}</p> : null}
      <Button icon="export" tone="primary" size="lg" className="w-full justify-center" disabled={props.held || props.empty} onClick={() => props.onExport(parts)}>
        {t('export.go')}
      </Button>
    </div>
  )

  const doneBox = render ? (
    <Presence show kind="fade" appear={!doneAtOpen.current} className="flex flex-col items-center gap-sp-2 py-sp-4 text-center">
      <Presence show kind="pop" appear={!doneAtOpen.current}>
        <span className="grid size-btn-lg place-items-center rounded-pill bg-accent text-on-accent">
          <Icon name="check" />
        </span>
      </Presence>
      <b className="font-display text-28 leading-tight font-reg tracking-display text-ink" role="status">
        {t('export.done')}
      </b>
      <span className="max-w-full text-12 break-all text-ink-3 tabular-nums">{render.sizeBytes ? `${name} · ${sizeLabel(render.sizeBytes)}` : name}</span>
      {props.unverified > 0 ? <p className="text-12 text-warn">{t('export.unverified', { n: props.unverified })}</p> : null}
      {props.stale ? <p className="text-12 text-ink-2">{t('export.stale')}</p> : null}
      <div className="mt-sp-2 flex flex-wrap justify-center gap-sp-1">
        <Button icon="play" tone="ghost" size="sm" onClick={view}>
          {t('export.view')}
        </Button>
        <Button icon="download" tone="primary" size="sm" onClick={save}>
          {t('export.save')}
        </Button>
        <Button icon="replay" tone="ghost" size="sm" onClick={() => setAgain(render.renderedAt)}>
          {t('export.again')}
        </Button>
      </div>
    </Presence>
  ) : null

  return (
    <aside
      aria-label={t('export.title')}
      className={`flex min-h-0 flex-col overflow-hidden bg-panel ${compact ? 'w-full flex-1' : 'h-full w-side max-w-full rounded-lg'}`}
    >
      <div className="flex h-head flex-none items-center gap-sp-2 pr-sp-4 pl-sp-3">
        <b className="font-med text-ink">{t('export.title')}</b>
        <span className="flex-1" />
        <span className="text-11 tracking-wide text-ink-3 uppercase">{t('export.kind')}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-sp-4 overflow-y-auto px-sp-4 pt-sp-3 pb-sp-4">
        <div className="flex items-center gap-sp-3">
          <span className={`block ${THUMB_ASPECT[props.format ?? '9:16']} w-[calc(var(--sz-xp-th)/2)] flex-none overflow-hidden rounded-sm bg-stage`}>
            {props.cover ? <img src={thumbUrl(projectId, props.cover, THUMB_CSS)} alt="" className="block size-full object-cover" /> : null}
          </span>
          <div className="flex min-w-0 flex-col gap-sp-0">
            <b className="font-med break-all text-ink">{name}</b>
            <span className="text-11 text-ink-3 tabular-nums">{t('export.meta', { quality: QUALITY, time: clockLabel(props.seconds) })}</span>
          </div>
        </div>
        <div className="flex flex-col">
          {row('layout', t('export.shape'), value(props.format && props.format !== '9:16' ? props.format : t('export.vertical')))}
          {row('monitor', t('export.quality'), value(QUALITY))}
          {PARTS.map((p) =>
            row(
              p.icon,
              labels[p.key][0],
              <Switch on={parts[p.key]} label={labels[p.key][1]} disabled={busy} onChange={(on) => setParts({ ...parts, [p.key]: on })} />,
            ),
          )}
        </div>
        <div className="mt-auto">{done ? doneBox : foot}</div>
      </div>
    </aside>
  )
}
