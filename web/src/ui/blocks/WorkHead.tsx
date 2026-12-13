import { useRef, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkKind } from '@shared/types'
import { FLOW_STEPS, NEXT_ICON, doneSteps, nextBlocked, nextKeyOf, nextPrimary, type FlowState, type FlowStep, type NextKey } from '../../lib/flow'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { Segmented } from '../parts/Segmented'
import { Steps } from '../parts/Steps'
import { Swap } from '../parts/motion/Swap'
import { useNarrow } from './narrow'

const STEP_ICON = { sources: 'book', plan: 'bulb', make: 'film', export: 'export' } as const
const NEXT_KEYS = Object.keys(NEXT_ICON) as NextKey[]
const VIEWS: WorkKind[] = ['studio', 'short']

interface WorkHeadProps {
  title: string
  sub?: string
  flow: FlowState
  onBack: () => void
  onStep: (step: FlowStep) => void
  onNext: () => void
  nextHeld?: boolean
  chat?: { open: boolean; disabled?: boolean; onToggle: () => void }
  history?: { open: boolean; onToggle: () => void }
  compact?: boolean
  kind?: WorkKind
  view?: { value: WorkKind; onChange: (view: WorkKind) => void }
  nextPop?: (anchor: RefObject<HTMLButtonElement | null>) => ReactNode
  nextOpen?: boolean
}

// i18n-dynamic: frame.step.
// i18n-dynamic: frame.next.
// i18n-dynamic: frame.nextShort.
// i18n-dynamic: works.kind.

export function WorkHead({ title, sub, flow, onBack, onStep, onNext, nextHeld = false, chat, history, compact, kind = 'short', view, nextPop, nextOpen = false }: WorkHeadProps) {
  const { t } = useTranslation()
  const nextRef = useRef<HTMLButtonElement | null>(null)
  const narrow = useNarrow()
  const ph = compact ?? narrow
  const key = nextKeyOf(flow)
  const shown = view?.value ?? kind
  const viewLabel = (v: WorkKind) => view && v === 'studio' ? t('studio.studioBadge') : t(`works.kind.${v}`)

  const steps = (
    <Steps
      label={t('frame.flow')}
      items={FLOW_STEPS.map((step) => ({ value: step, icon: STEP_ICON[step], text: t(`frame.step.${step}`) }))}
      value={flow.step}
      done={doneSteps(flow)}
      stale={flow.stale ? { value: 'make', tip: t('frame.stale') } : undefined}
      compact={ph}
      onSelect={onStep}
    />
  )
  const next = (
    <Button
      ref={nextRef}
      icon={NEXT_ICON[key]}
      popup={nextPop ? 'dialog' : undefined}
      expanded={nextPop ? nextOpen : undefined}
      lead={
        <Swap
          className="flex-none"
          active={key}
          items={NEXT_KEYS.map((k) => ({ key: k, node: <Icon name={NEXT_ICON[k]} size="sm" /> }))}
        />
      }
      tone={nextPrimary(flow) ? 'primary' : 'plain'}
      size={ph ? 'sm' : 'md'}
      disabled={nextBlocked(flow) || nextHeld}
      onClick={onNext}
    >
      {ph ? t(`frame.nextShort.${key}`) : t(`frame.next.${key}`)}
    </Button>
  )

  return (
    <>
      <header
        className={
          ph
            ? 'relative flex h-head-ph flex-none items-center gap-sp-1 px-sp-2'
            : 'relative flex h-head flex-none items-center gap-sp-2 px-sp-3'
        }
      >
        <Button icon="back" label={t('frame.list')} onClick={onBack} />
        <div className="flex min-w-0 flex-col pl-sp-1 text-ink">
          <b
            className={
              ph
                ? 'max-w-[calc(var(--sz-tile-w)+var(--sp-4))] truncate text-14 leading-snug font-med'
                : 'max-w-[calc(var(--sz-tile-w)*3)] truncate text-16 leading-snug font-med'
            }
          >
            {title}
          </b>
          {sub ? (
            <span className="flex items-center gap-sp-1 text-11 whitespace-nowrap text-ink-3">
              <Icon name={shown} size="xs" />
              {`${viewLabel(shown)} · ${sub}`}
            </span>
          ) : null}
        </div>
        {ph ? null : (
          <div className="flex min-w-0 flex-1 justify-center lg:pointer-events-none lg:absolute lg:inset-0 lg:items-center">
            <div className="lg:pointer-events-auto">{steps}</div>
          </div>
        )}
        <div className={ph ? 'relative ml-auto flex items-center gap-sp-1' : 'relative ml-auto flex items-center gap-sp-2'}>
          {history ? <Button icon="history" label={t('history.open')} pressed={history.open} onClick={history.onToggle} /> : null}
          {view ? (
            <Segmented
              label={t('frame.view')}
              size={ph ? 'md' : 'lg'}
              value={view.value}
              onChange={view.onChange}
              items={VIEWS.map((v) => ({ value: v, icon: v, tip: viewLabel(v) }))}
            />
          ) : null}
          {ph || !chat ? null : (
            <Button
              icon="sparkle"
              iconTone="ai"
              label={t('frame.chat')}
              pressed={chat.open}
              disabled={chat.disabled}
              onClick={chat.onToggle}
            />
          )}
          {ph ? null : next}
        </div>
      </header>
      {ph ? (
        <div className="flex h-wk-sub flex-none items-center gap-sp-2 px-sp-3">
          {steps}
          <span className="flex-1" />
          {next}
        </div>
      ) : null}
      {nextPop?.(nextRef)}
    </>
  )
}
