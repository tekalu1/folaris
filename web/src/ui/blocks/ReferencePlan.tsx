import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BriefBody, Reference, ReferenceAnalysis } from '@shared/types'
import type { PlanDecision } from '../../lib/api'
import { layoutScenes } from '../../lib/reference-layout'
import { clockLabel } from '../../lib/format'
import { UPLOAD_RULES } from '../../lib/sources'
import { FilePicker } from '../parts/FilePicker'
import { Fill } from '../parts/motion/Fill'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { TextField } from '../parts/TextField'

type Plan = NonNullable<BriefBody['referencePlan']>

export function PlanSummary({ plan, busy, onEdit }: { plan?: Plan; busy: boolean; onEdit: () => void }) {
  const { t } = useTranslation()
  const summary = !plan ? t('references:plan') : plan.status === 'skipped' ? t('references:skipped')
    : [plan.includeStats ? t('references:both') : t('references:script'), t('references:videos', { n: plan.count }), plan.conditions].join(' · ')
  return (
    <div className="flex items-center gap-sp-2 px-sp-2 text-12 text-ink-3">
      <Icon name="search" size="xs" />
      <span className="min-w-0 flex-1 truncate" title={summary}>{summary}</span>
      <Button icon="pencil" size="sm" tone="ghost" disabled={busy} onClick={onEdit}>
        {plan && plan.status !== 'proposed' ? t('references:edit') : t('references:decide')}
      </Button>
    </div>
  )
}

interface PlanProps {
  brief: BriefBody
  busy: Set<string>
  blocked: boolean
  onDecide: (input: PlanDecision) => void
  onContinue: (partial: Reference[]) => void
}

export function ReferencePlan({ brief, busy, blocked, onDecide, onContinue }: PlanProps) {
  const { t } = useTranslation()
  const plan = brief.referencePlan
  const [count, setCount] = useState(plan?.count ?? 2)
  const [conditions, setConditions] = useState(plan?.conditions ?? '')
  const [stats, setStats] = useState(plan?.includeStats ?? false)
  const card = useRef<HTMLDivElement>(null)
  const proposed = plan?.status === 'proposed'
  useEffect(() => {
    if (proposed) card.current?.scrollIntoView({ block: 'nearest' })
  }, [proposed])
  const pending = busy.has('plan')
  const refs = brief.references ?? []
  const failed = refs.filter(r => r.analysis && !r.analysis.continued && ['partial', 'failed', 'cancelled'].includes(r.analysis.status))
  const partial = failed.filter(r => r.analysis?.scenes.length)
  const resume = plan?.status === 'confirmed' && (!plan.searched || refs.some(r =>
    r.planId === plan.id && (!r.analysis || r.analysis.status === 'pending' || r.analysis.status === 'reading'),
  ))
  if (!proposed && !failed.length && !resume && !pending) return null
  return (
    <div ref={card} className="mt-sp-3 flex min-w-0 flex-col gap-sp-2 rounded-lg bg-raised p-sp-3 text-13 text-ink">
      {proposed && <>
        <div className="flex items-center gap-sp-2 font-med">
          <Icon name="search" size="sm" />{t('references:plan')}
          <span className="ml-auto text-12 text-ink-3">{t('references:estimate', { n: count * 30 })}</span>
        </div>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-sp-2">
          <span className="text-12 text-ink-3">{t('references:use')}</span>
          <div className="flex flex-wrap gap-sp-1">
            <Button icon="script" variant="tag" pressed disabled>{t('references:required')}</Button>
            <Button icon="sparkle" variant="tag" pressed={stats} disabled={pending} onClick={() => setStats(!stats)}>{t('references:stats')}</Button>
          </div>
          <span className="text-12 text-ink-3">{t('references:count')}</span>
          <div className="flex items-center gap-sp-2 tabular-nums">
            <Button size="sm" icon="minus" label={t('references:less')} disabled={pending || count <= 1} onClick={() => setCount(count - 1)} />
            {t('references:videos', { n: count })}
            <Button size="sm" icon="plus" label={t('references:more')} disabled={pending || count >= 6} onClick={() => setCount(count + 1)} />
          </div>
          <span className="text-12 text-ink-3">{t('references:condition')}</span>
          <TextField lead="search" label={t('references:condition')} value={conditions} maxLength={200} disabled={pending} onChange={setConditions} />
        </div>
        <div className="flex flex-wrap gap-sp-1">
          <Button icon="check" size="sm" tone="primary" disabled={blocked || pending || !conditions.trim()}
            onClick={() => onDecide({ action: 'confirm', planId: plan.id, count, conditions: conditions.trim(), includeStats: stats })}>
            {t('references:collect')}
          </Button>
          <Button icon="play" size="sm" tone="ghost" disabled={pending} onClick={() => onDecide({ action: 'skip', planId: plan.id })}>
            {t('references:skip')}
          </Button>
        </div>
      </>}
      {pending ? <span role="status">{t('references:working')}</span> : resume && (
        <Button icon="refresh" size="sm" disabled={blocked} onClick={() => onDecide({ action: 'resume', planId: plan.id })}>
          {plan.searchError ? t('references:searchFailed') : t('references:resume')}
        </Button>
      )}
      {!!failed.length && <div className="flex flex-wrap items-center gap-sp-2">
        {t('references:failedCount', { n: failed.length })}
        <Button size="sm" icon="play" disabled={blocked || busy.size > 0} onClick={() => onContinue(partial)}>{t('references:continue')}</Button>
      </div>}
    </div>
  )
}

function Coverage({ analysis }: { analysis: ReferenceAnalysis }) {
  const { t } = useTranslation()
  const { segments, scenes, durationSec } = analysis
  const errors = segments.map(s => s.error)
  const incomplete = segments.some(s => s.status !== 'complete')
  const checks: [string, boolean][] = [
    [t('references:length'), errors.includes('outside') || errors.includes('invalid_time') || scenes.some(s => s.endSec > durationSec || s.startSec < 0 || s.endSec <= s.startSec)],
    [t('references:order'), scenes.some((s, i) => i > 0 && s.startSec < scenes[i - 1]!.startSec)],
    [t('references:overlap'), errors.includes('overlap') || scenes.some((s, i) => i > 0 && s.startSec < scenes[i - 1]!.endSec)],
    [t('references:gap'), errors.includes('gap') || scenes.some((s, i) => s.startSec > (i ? scenes[i - 1]!.endSec : 0)) || (scenes.at(-1)?.endSec ?? 0) < durationSec],
  ]
  return (
    <div className="flex flex-col gap-sp-1">
      <div className="flex flex-wrap gap-sp-0">
        {segments.map((s, i) => (
          <span key={s.startSec} title={clockLabel(s.startSec) + ' – ' + clockLabel(s.endSec)}
            className={`flex flex-1 items-center justify-center rounded-xs bg-well p-sp-0 ${s.status === 'failed' ? 'text-danger' : 'text-ink-2'}`}>
            {i + 1}<Icon size="xs" name={s.status === 'complete' ? 'check' : s.status === 'failed' ? 'close' : 'minus'} />
          </span>
        ))}
      </div>
      {checks.map(([label, bad]) => (
        <div key={label} className="flex justify-between gap-sp-1">
          {label}<span className={bad ? 'text-danger' : 'text-ink-3'}>{bad ? t('references:bad') : incomplete ? t('references:unknown') : t('references:ok')}</span>
        </div>
      ))}
    </div>
  )
}

interface StatusProps {
  onView: () => void
  requestFailed?: boolean
  item: Reference
  busy: boolean
  onRead: () => void
  onRemove: () => void
  onUpload: (files: File[]) => void
}

export function ReferenceStatus({ item, busy, requestFailed, onRead, onRemove, onUpload, onView }: StatusProps) {
  const { t } = useTranslation()
  const fixed = item.corrections?.length ? layoutScenes(item).filter(scene => scene.fixed).length : 0
  const a = item.analysis
  if (!a && (item.kind === 'image' || !(item.site === 'youtube' || item.file?.startsWith('attachments/')))) return null
  const access = item.metadata?.availability
  const unavailable = access && access !== 'public'
  const done = a?.status === 'complete'
  const running = !requestFailed && (a?.status === 'reading' || a?.status === 'pending' || (!a && busy))
  const segments = a?.segments ?? []
  const complete = segments.filter(s => s.status === 'complete').length
  const failed = segments.filter(s => s.status === 'failed').length
  const current = segments.findIndex(s => s.status === 'reading')
  const retry = current >= 0 && segments[current].attempts > 1
  const long = segments.length > 1
  return (
    <div className="flex min-w-0 flex-col gap-sp-1 break-words text-11 leading-snug text-ink-2">
      {running ? <div role="status" className="flex flex-col gap-sp-1">
        <span>{long || (item.durationSec ?? 0) > 240 ? t('references:heavy') : t('references:light')} · {t('references:remaining', { n: a?.remainingSec || 30 })}</span>
        {current >= 0 && <span>{retry ? t('references:retryingPart', { n: current + 1, total: segments.length })
          : t('references:readingPart', { n: current + 1, total: segments.length })}</span>}
        <Fill label={item.title} share={(complete + failed) / (segments.length || 1)} thin />
      </div> : unavailable ? <>
        <span className="text-danger">{access === 'private' ? t('references:private') : access === 'unlisted' ? t('references:unlisted') : t('references:unavailable')}</span>
        <FilePicker icon="upload" label={t('references:upload')} accept={UPLOAD_RULES.video.accept} multiple={false} onPick={onUpload}>
          {t('references:upload')}
        </FilePicker>
      </> : requestFailed && !done ? <span role="alert" className="text-danger">{t('references:requestFailed')}</span>
      : a && !done && <span className="text-danger">
        {a.error && !segments.some(s => s.error === a.error) ? a.error : t('references:failed')}
      </span>}
      {!!segments.length && (running || failed > 0) && <span>{t('references:progress', { n: complete, failed })}</span>}
      {done && a.includeStats && !item.reasons?.length && !busy && (
        <Button icon="refresh" size="sm" onClick={onRead}>{t('references:retryStats')}</Button>
      )}
      {a && long && !running && <Coverage analysis={a} />}
      {!!a?.scenes.length && <>
        <span>{t('references:scenes', { n: a.scenes.length })} · {item.reasons?.length ? t('references:stats') : t('references:noStats')}</span>
        <span>{t('references:policies', { n: item.policies?.length ?? 0 })}</span>
        <div className="flex flex-wrap items-center justify-between gap-sp-1">
          {fixed ? t('references:counts', { draft: a.scenes.length - fixed, fixed }) : t('references:draft')}
          <Button icon="script" size="sm" onClick={onView}>{t('references:view')}</Button>
        </div>
      </>}
      {!done && !busy && !running && <div className="flex flex-wrap gap-sp-1">
        <Button icon="refresh" size="sm" onClick={onRead}>
          {!a && !requestFailed ? t('references:read') : long && complete < segments.length ? t('references:retryParts') : t('references:retry')}
        </Button>
        {(a || requestFailed) && <Button icon="close" size="sm" tone="ghost" onClick={onRemove}>{t('references:remove')}</Button>}
      </div>}
    </div>
  )
}
