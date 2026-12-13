import { useEffect, useId, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { RunInfo, RunTaskProgress, StageProgress } from '../../types'
import { activeTask, clockLabel, countedTasks, durationParts, progressNotice, stepDurations, type ProgressConnection, type ProgressNotice } from '../../lib/progress'
import { Button } from '../parts/Button'
import { Icon, type IconName } from '../parts/Icon'
import { Fill } from '../parts/motion/Fill'

// i18n-dynamic: progress.tool.
// i18n-dynamic: progress.stage.
const TOOLS = new Set(['research', 'fetch_url', 'save_notes', 'save_script', 'ask_reader', 'split_beats', 'generate_image', 'find_image', 'synthesize', 'make_bgm', 'render'])
const toolKey = (tool: string) => (TOOLS.has(tool) ? `progress.tool.${tool}` : 'progress.tool.generic')

function sinceLabel(t: TFunction, at: string | number | undefined | null, now: number): string {
  if (!at) return t('progress.unknown')
  const seconds = Math.max(0, Math.floor((now - (typeof at === 'number' ? at : Date.parse(at))) / 1000))
  return t('progress.since', { seconds })
}

function noticeHead(t: TFunction, notice: ProgressNotice): string {
  switch (notice.kind) {
    case 'offline': return t('progress.offline.label')
    case 'stopping': return t('progress.stopping.label')
    case 'error': return notice.imageFailures ? t('progress.error.images', { n: notice.imageFailures }) : t('progress.error.label')
    case 'cancelled': return t('progress.cancelled.label')
    case 'retry': return notice.seconds ? t('progress.retry.label', { seconds: notice.seconds }) : t('progress.retry.waiting')
    default: return ''
  }
}

function noticeBody(t: TFunction, notice: ProgressNotice): string {
  const partial = notice.partial ? t('progress.partialSuffix') : ''
  switch (notice.kind) {
    case 'offline':
      return notice.lastSeenAt
        ? t('progress.offline.lastSeen', { time: new Date(notice.lastSeenAt).toLocaleTimeString(t('progress.locale'), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })
        : t('progress.offline.waiting')
    case 'stopping': return t('progress.stopping.note')
    case 'error': return notice.error ?? t('progress.error.note')
    case 'cancelled': return t('progress.cancelled.note')
    case 'retry': {
      const others = notice.others ? t('progress.retry.others', { n: notice.others }) : ''
      return `${notice.reason ?? ''} · ${notice.attempt} / ${t('progress.retry.max', { max: notice.max })}${others}${partial}`
    }
    case 'slow': {
      const base = notice.remainingMs === undefined
        ? t('progress.slow.label')
        : notice.remainingMs <= 0
          ? t('progress.slow.over')
          : t('progress.slow.until', { time: clockLabel(notice.remainingMs / 1000) })
      return `${base}${partial}`
    }
    case 'partial':
      return notice.error ? t('progress.partial.task') : t('progress.partial.count', { n: notice.failedCount })
    default: return ''
  }
}

export function ConnectionNotice({ connection, onRetry }: { connection: ProgressConnection; onRetry: () => void }) {
  const { t } = useTranslation()
  // Polling still supplies current status; the transport change is a detail.
  if (connection.state === 'live' || connection.state === 'polling') return null
  return (
    <div role="status" className="mb-sp-3 flex flex-wrap items-center gap-sp-3 rounded-lg bg-panel p-sp-3 text-13 text-ink-2">
      <span className="min-w-0 flex-1">{connection.state === 'connecting' ? t('progress.connection.checking') : t('progress.connection.offline')}</span>
      {connection.state === 'offline' ? <Button icon="refresh" size="sm" tone="plain" onClick={onRetry}>{t('progress.connection.reconnect')}</Button> : null}
    </div>
  )
}

function Count({ label, count, frames = false, stale = false }: { label: string; count: { done: number; total: number; failed?: number }; frames?: boolean; stale?: boolean }) {
  const { t } = useTranslation()
  const done = Math.min(count.total, Math.max(0, count.done))
  const share = done / Math.max(1, count.total)
  return (
    <div>
      <div className="mb-sp-2 flex flex-wrap justify-between gap-sp-2 text-13">
        <span className="text-ink-3">{label}</span>
        <span className="tabular-nums">
          {frames ? `${Math.floor(share * 100)}%` : t('progress.count', { done, total: count.total })}
          {count.failed ? <span className="text-warn">{t('progress.failedCount', { n: count.failed })}</span> : ''}
        </span>
      </div>
      <Fill share={share} label={label} meter='accent' className={stale ? 'opacity-50' : ''} />
    </div>
  )
}

export function RunProgressPanel({ run, connection, progress, summary, stopping = false, starting = false, retryDisabled = false, onCancel, onRetry, onReconnect }: {
  run: RunInfo
  connection: ProgressConnection
  progress?: StageProgress
  summary?: string
  stopping?: boolean
  starting?: boolean
  retryDisabled?: boolean
  onCancel: () => void
  onRetry: () => void
  onReconnect: () => void
}) {
  const { t } = useTranslation()
  const [now, setNow] = useState(Date.now())
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  useEffect(() => { setExpanded(false) }, [run.runId])
  useEffect(() => { if (run.state !== 'running') return; const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer) }, [run.state, run.runId])
  const task = activeTask(run)
  const tasks = run.tasks ?? []
  const active = tasks.filter((task) => task.state === 'running')
  const live = run.state === 'running'
  const notice = progressNotice(stopping ? { ...run, stopping: true } : run, connection, now)
  const offline = notice.kind === 'offline'
  const warning = ['offline', 'retry', 'slow', 'error', 'partial'].includes(notice.kind)
  const elapsed = ((live ? now : Date.parse(run.finishedAt ?? run.updatedAt ?? run.startedAt)) - Date.parse(run.startedAt)) / 1000
  const stage = t(`progress.stage.${run.stage}`)
  const label = noticeHead(t, notice) || (run.state === 'done'
    ? t('progress.done', { stage })
    : active.length > 1 && run.stage === 'beats'
      ? t('progress.makingMedia')
      : task?.label ?? t('progress.preparing'))
  const note = noticeBody(t, notice) || (run.state === 'done' ? summary : live && run.stage === 'research' && task?.phase === 'waiting' ? t('progress.waitingAnswer') : '')
  const latest = (field: 'providerLastEventAt' | 'contentLastReceivedAt') => tasks.map((task) => task[field]).filter((at): at is string => !!at).sort().at(-1)
  const counts = countedTasks(run)
  const renderTask = [...tasks].reverse().find((task) => task.render)
  const icon: IconName = warning ? 'info' : run.state === 'done' ? 'check' : run.stage === 'research' ? 'search' : run.stage === 'beats' ? 'image' : 'film'
  const retryLabel = run.stage === 'beats' ? t('progress.retryBeats') : run.state === 'cancelled' ? t('progress.resume') : t('progress.retryRun')
  const future = run.stage === 'research' ? t('progress.future.research') : run.stage === 'render' ? t('progress.future.render') : t('progress.future.assets')
  const stamp = (at: string | number | undefined | null) => offline && at
    ? t('progress.atTime', { time: new Date(at).toLocaleTimeString(t('progress.locale')) })
    : sinceLabel(t, at, now)
  const responseTasks = tasks.some((task) => ['research', 'split_beats'].includes(task.tool))

  return (
    <section className="mx-auto mb-sp-4 w-full max-w-ch-col rounded-xl bg-panel p-sp-4 sm:p-sp-5" aria-label={t('progress.aria', { stage })}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-sp-3 gap-y-sp-2 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
        <span className={`mt-sp-0 flex size-icon-lg items-center justify-center ${warning ? 'text-warn' : 'text-accent'}`}><Icon name={icon} size="sm" /></span>
        <div className="min-w-0">
          <h2 role="status" aria-live="polite" className="text-16 leading-snug font-semi">{label}</h2>
          {note ? <p role={warning ? 'status' : undefined} className={`mt-sp-1 break-words text-13 leading-snug ${warning ? 'text-warn' : 'text-ink-3'}`}>{note}</p> : null}
        </div>
        <span className="col-start-2 text-12 whitespace-nowrap tabular-nums text-ink-3 sm:col-start-auto sm:pt-sp-1">{t('progress.elapsed', { time: clockLabel(elapsed) })}</span>
      </div>

      {counts.length > 0 && run.state !== 'done' ? <div className="mt-sp-4 space-y-sp-3">{counts.map((task) => <Count key={task.id} label={t(toolKey(task.tool))} count={task.count!} stale={offline} />)}</div> : null}
      {counts.length === 0 && live && progress ? (
        <div className="mt-sp-4 space-y-sp-3">
          {progress.images.total > 0 ? <Count label={t('progress.images')} count={progress.images} stale={offline} /> : null}
          {progress.audio.total > 0 ? <Count label={t('progress.audio')} count={progress.audio} stale={offline} /> : null}
        </div>
      ) : null}
      {renderTask?.render && live ? <div className="mt-sp-4"><Count label={t('progress.render')} frames count={{ done: renderTask.render.rendered, total: renderTask.render.total }} stale={offline} /></div> : null}

      <div className="mt-sp-3 flex flex-wrap items-center justify-between gap-x-sp-3 gap-y-sp-1">
        <Button icon={expanded ? 'up' : 'down'} size="sm" tone="ghost" controls={detailsId} expanded={expanded} onClick={() => setExpanded((value) => !value)}>
          {expanded ? t('progress.detailsClose') : t('progress.detailsOpen')}
        </Button>
        {offline ? (
          <Button icon="refresh" size="sm" tone="plain" onClick={onReconnect}>{t('progress.connection.reconnect')}</Button>
        ) : live ? (
          <Button icon="close" size="sm" tone="plain" disabled={stopping || run.stopping} onClick={onCancel}>{stopping || run.stopping ? t('progress.cancelling') : t('progress.cancel')}</Button>
        ) : (run.state === 'error' || run.state === 'cancelled') ? (
          <Button icon="replay" size="sm" tone="plain" disabled={retryDisabled || starting || connection.state === 'connecting'} onClick={onRetry}>{starting ? t('progress.starting') : retryLabel}</Button>
        ) : null}
      </div>

      <div id={detailsId} hidden={!expanded} className="mt-sp-2 pt-sp-3">
        {tasks.map((task) => <TaskDetails key={task.id} task={task} run={run} multiple={tasks.length > 1} now={now} />)}
        {live && task && !['saving', 'done'].includes(task.phase) ? <p className="mt-sp-3 flex gap-sp-2 text-13 text-ink-3"><span aria-hidden="true">○</span>{future}</p> : null}
        {(live || renderTask?.render) ? (
          <dl className="mt-sp-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-sp-3 gap-y-sp-2 pt-sp-3 text-12 text-ink-3 [&_dd]:break-words [&_dd]:text-right [&_dd]:tabular-nums">
            {live ? <>
              <dt>{t('progress.detail.connection')}</dt><dd>{offline ? t('progress.detail.unconfirmed') : `${stamp(connection.lastSeenAt)}${connection.state === 'polling' ? t('progress.detail.polling') : ''}`}</dd>
              {responseTasks ? <><dt>{t('progress.detail.answer')}</dt><dd>{latest('contentLastReceivedAt') ? stamp(latest('contentLastReceivedAt')) : t('progress.detail.noAnswer')}</dd></> : null}
              {latest('providerLastEventAt') ? <><dt>{t('progress.detail.provider')}</dt><dd>{stamp(latest('providerLastEventAt'))}</dd></> : null}
              {renderTask?.render ? <><dt>{t('progress.detail.renderedAt')}</dt><dd>{stamp(renderTask.updatedAt)}</dd></> : null}
            </> : null}
            {renderTask?.render ? <><dt>{t('progress.detail.rendered')}</dt><dd>{renderTask.render.rendered} / {renderTask.render.total}</dd><dt>{t('progress.detail.encoded')}</dt><dd>{renderTask.render.encoded} / {renderTask.render.total}</dd></> : null}
            {live ? active.map((task) => task.deadlineAt ? <div key={task.id} className="contents"><dt>{active.length > 1 ? t('progress.detail.deadlineOf', { tool: t(toolKey(task.tool)) }) : t('progress.detail.deadline')}</dt><dd>{clockLabel((Date.parse(task.deadlineAt) - now) / 1000)}</dd></div> : null) : null}
          </dl>
        ) : null}
        {live && run.stage === 'research' ? <p className="mt-sp-3 text-12 leading-snug text-ink-3">{t('progress.detail.researchNote')}</p> : null}
        {run.stage === 'render' ? <p className="mt-sp-3 text-12 leading-snug text-ink-3">{t('progress.detail.renderNote')}</p> : null}
        {counts.length > 0 ? <p className="mt-sp-3 text-12 leading-snug text-ink-3">{t('progress.detail.countNote')}</p> : null}
      </div>
    </section>
  )
}

function durationText(t: TFunction, seconds: number): string {
  const parts = durationParts(seconds)
  if (parts.kind === 'subsecond') return t('progress.duration.subsecond')
  if (parts.kind === 'seconds') return t('progress.duration.seconds', { seconds: parts.seconds })
  return t('progress.duration.minutes', { minutes: parts.minutes, seconds: parts.rest })
}

function TaskDetails({ task, run, multiple, now }: { task: RunTaskProgress; run: RunInfo; multiple: boolean; now: number }) {
  const { t } = useTranslation()
  const running = run.state === 'running' && task.state === 'running'
  const durations = stepDurations(task, running, now)
  return (
    <div className="mb-sp-3 last:mb-0">
      {multiple ? <h3 className="mb-sp-2 text-13 font-semi">{t(toolKey(task.tool))}</h3> : null}
      <ol className="space-y-sp-2">{task.steps.map((step, index) => {
        const last = index === task.steps.length - 1
        const partial = last && (task.count?.failed ?? 0) > 0
        const done = !last || task.state === 'done' && !partial
        const text = last && !running && run.state !== 'cancelled' ? task.label : step.label
        const state = last && run.state === 'cancelled' && task.state !== 'done' ? t('progress.state.cancelled') : partial ? t('progress.state.partial') : last && task.state === 'error' ? t('progress.state.stopped') : ''
        return (
          <li key={`${index}-${step.phase}`} className={`flex items-start gap-sp-2 text-13 ${last && running ? 'text-accent' : ''}`}>
            <span aria-hidden="true" className={`w-sp-3 shrink-0 text-center ${done ? 'text-ok' : partial ? 'text-warn' : 'text-ink-3'}`}>{done ? '✓' : running ? '•' : '—'}</span>
            <span className="min-w-0 flex-1 break-words">{text}{state}</span>
            {durations[index] !== undefined ? <span className="shrink-0 text-12 tabular-nums text-ink-3">{durationText(t, durations[index]!)}</span> : null}
          </li>
        )
      })}</ol>
      {task.detail ? <p className="mt-sp-2 break-words text-12 leading-snug text-ink-3">{task.detail}</p> : null}
      {task.count && run.state === 'done' ? <p className="mt-sp-2 text-12 tabular-nums text-ink-3">{t('progress.savedCount', { done: task.count.done, total: task.count.total })}{task.count.failed ? t('progress.failedCount', { n: task.count.failed }) : ''}</p> : null}
      {running && task.phase === 'retry' && task.retry ? <p className="mt-sp-2 text-12 text-warn">{task.retry.reason} · {t('progress.retry.detail', { attempt: task.retry.attempt, max: task.retry.max, seconds: Math.max(0, Math.ceil((Date.parse(task.retry.nextAt) - now) / 1000)) })}</p> : null}
    </div>
  )
}
