import { useTranslation } from 'react-i18next'
import type { DocumentsView, ReadingState } from '@shared/types'
import { clockLabel } from '../../../lib/format'
import { useElapsed } from '../../../lib/useElapsed'
import { Button } from '../../parts/Button'
import { Icon } from '../../parts/Icon'
import { Notice } from '../../parts/Notice'
import { Spin } from '../../parts/motion/Spin'

// i18n-dynamic: sources.step.
// i18n-dynamic: sources.state.
// i18n-dynamic: sources.failed.

const STEPS = ['extract', 'read', 'locate', 'check', 'verified'] as const
type ReadStep = (typeof STEPS)[number]
type StepState = 'done' | 'now' | 'wait' | 'stop'

type Phase = 'idle' | 'extract' | 'read' | 'verify' | 'done'

function phaseOf(view: DocumentsView | null): Phase {
  if (!view) return 'idle'
  const status = view.reading.status
  if (status === 'reading') return 'read'
  if (status === 'verifying') return 'verify'
  if (status === 'verified' && !view.stale) return 'done'
  if (status === 'extracting' || view.documents.some((d) => d.status === 'extracting')) return 'extract'
  return 'idle'
}

function stateOf(step: ReadStep, phase: Phase, extracted: boolean): StepState {
  if (phase === 'done') return 'done'
  if (step === 'extract') return phase === 'extract' ? 'now' : phase === 'idle' && !extracted ? 'wait' : 'done'
  if (step === 'read') return phase === 'read' ? 'now' : phase === 'verify' ? 'done' : 'wait'
  if (step === 'locate' || step === 'check') return phase === 'verify' ? 'now' : 'wait'
  return 'wait'
}

type Failed = Extract<ReadingState, { status: 'failed' }>

function stoppedStateOf(step: ReadStep, failureStep: ReadStep): StepState {
  const stop = STEPS.indexOf(failureStep)
  const index = STEPS.indexOf(step)
  return index < stop ? 'done' : index === stop ? 'stop' : 'wait'
}

function StepMark({ state, index, cancelled }: { state: StepState; index: number; cancelled: boolean }) {
  if (state === 'stop') {
    return (
      <span className={`grid size-icon-lg flex-none place-items-center ${cancelled ? 'text-ink-3' : 'text-danger'}`}>
        <Icon name={cancelled ? 'close' : 'warn'} size="sm" />
      </span>
    )
  }
  if (state === 'done') {
    return (
      <span className="grid size-icon-lg flex-none place-items-center text-ok">
        <Icon name="check" size="sm" />
      </span>
    )
  }
  if (state === 'now') {
    return (
      <span className="grid size-icon-lg flex-none place-items-center text-accent">
        <Spin>
          <Icon name="spinner" size="sm" />
        </Spin>
      </span>
    )
  }
  return <span className="grid size-icon-lg flex-none place-items-center rounded-pill bg-raised text-12 text-ink-3 tabular-nums">{index + 1}</span>
}

export function ReadingSteps({ view, cancelling, onCancel }: { view: DocumentsView | null; cancelling: boolean; onCancel: () => void }) {
  const { t } = useTranslation()
  const phase = phaseOf(view)
  const running = phase === 'read' || phase === 'verify'
  const reading = view?.reading
  const elapsed = useElapsed(running && reading && 'startedAt' in reading ? reading.startedAt : undefined)
  const extracted = (view?.documents.length ?? 0) > 0
  const failed: Failed | null = reading?.status === 'failed' ? reading : null
  const failureStep = failed?.code !== 'quote_mismatch' ? 'read' : view?.dropped.some(d => d.reason === 'reject') ? 'check' : 'locate'

  return (
    <section aria-label={t('sources.process.title')} className="flex flex-col gap-sp-4 rounded-xl bg-panel p-sp-4 sm:p-sp-5">
      <div className="flex flex-col gap-sp-1">
        <h2 className="text-16 leading-snug font-semi text-ink">{t('sources.process.title')}</h2>
        <p className="text-13 leading-snug text-ink-3">{t('sources.process.sub')}</p>
      </div>
      <ol className="flex flex-col">
        {STEPS.map((step, index) => {
          const state = failed ? stoppedStateOf(step, failureStep) : stateOf(step, phase, extracted)
          return (
            <li key={step} aria-current={state === 'now' ? 'step' : undefined} className="flex min-h-btn items-center gap-sp-3">
              <StepMark state={state} index={index} cancelled={failed?.code === 'cancelled'} />
              <span className={`min-w-0 flex-1 text-14 leading-snug ${state === 'now' || state === 'stop' ? 'font-med text-ink' : state === 'done' ? 'text-ink-2' : 'text-ink-3'}`}>
                {t(`sources.step.${step}`)}
                <span className="sr-only">{` (${t(`sources.state.${state}`)})`}</span>
              </span>
              {step === 'read' ? <span className="flex-none rounded-pill bg-raised px-sp-2 py-sp-0 text-12 font-med text-ink-2">{t('sources.step.readNote')}</span> : null}
            </li>
          )
        })}
      </ol>
      {running ? (
        <div className="flex flex-col gap-sp-3">
          <div className="flex flex-wrap items-center gap-sp-3">
            <span role="timer" aria-live="off" className="min-w-0 flex-1 text-13 text-ink-2 tabular-nums">
              {t('sources.elapsed', { time: clockLabel(elapsed ?? 0) })}
            </span>
            <Button
              icon="close"
              size="sm"
              lead={
                cancelling ? (
                  <Spin>
                    <Icon name="spinner" size="sm" />
                  </Spin>
                ) : undefined
              }
              disabled={cancelling}
              onClick={onCancel}
            >
              {cancelling ? t('sources.cancelling') : t('sources.cancel')}
            </Button>
          </div>
          <Notice text={t('sources.patience')} icon="clock" />
        </div>
      ) : null}
      {failed ? <Notice text={`${failureStep === 'check' ? t('sources.findings.none') : t(`sources.failed.${failed.code}`)} ${failed.detail ? failed.detail + '. ' : ''}${failed.requests === 0 ? t('sources.sent0') : t('sources.sent1')}`} level={failed.code === 'cancelled' ? 'info' : 'full'} icon={failed.code === 'cancelled' ? 'info' : 'warn'} alert /> : null}
      {view?.stale && view.evidence ? <Notice text={t('sources.stale')} level="near" icon="refresh" /> : null}
    </section>
  )
}
