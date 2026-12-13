import { Fragment, useId } from 'react'
import { Button } from './Button'
import { Icon, type IconName } from './Icon'
import { Swap } from './motion/Swap'

interface StepItem<V extends string> {
  value: V
  icon: IconName
  text: string
}

interface StepsProps<V extends string> {
  label: string
  items: StepItem<V>[]
  aside?: StepItem<V>
  value: V
  done: readonly V[]
  stale?: { value: V; tip: string }
  compact?: boolean
  onSelect: (value: V) => void
}

const PILL = 'relative isolate inline-flex flex-none items-center gap-sp-0 rounded-pill bg-field p-sp-0'

export function Steps<V extends string>({ label, items, aside, value, done, stale, compact = false, onSelect }: StepsProps<V>) {
  const group = useId()
  const step = (it: StepItem<V>) => {
    const on = it.value === value
    const isDone = !on && done.includes(it.value)
    const isStale = stale?.value === it.value
    const named = !compact || on
    return (
      <Button
        variant="step"
        size={compact ? 'sm' : 'md'}
        icon={it.icon}
        label={named ? undefined : it.text}
        tip={named && isStale ? stale.tip : undefined}
        checked={on}
        indicator={group}
        onClick={() => {
          if (!on) onSelect(it.value)
        }}
        lead={
          <>
            <Swap
              className="size-icon-sm flex-none"
              active={isDone ? 'check' : 'icon'}
              items={[
                { key: 'icon', node: <Icon name={it.icon} size="sm" /> },
                { key: 'check', node: <Icon name="check" size="sm" className="text-accent" /> },
              ]}
            />
            <span aria-hidden="true" className="absolute top-0 right-0 flex text-ai">
              <Swap
                active={isStale ? 'on' : 'off'}
                items={[
                  { key: 'on', node: <Icon name="refresh" size="2xs" /> },
                  { key: 'off', node: null },
                ]}
              />
            </span>
          </>
        }
      >
        {named ? it.text : undefined}
      </Button>
    )
  }
  const flow = items.map((it, k) => (
    <Fragment key={it.value}>
      {k > 0 ? (
        <span aria-hidden="true" className="flex flex-none text-ink-4">
          <Icon name="chevron" size="2xs" />
        </span>
      ) : null}
      {step(it)}
    </Fragment>
  ))
  if (!aside) {
    return (
      <nav aria-label={label} className={PILL}>
        {flow}
      </nav>
    )
  }
  return (
    <nav aria-label={label} className="flex flex-none items-center gap-sp-2">
      <span className={PILL}>{flow}</span>
      <span className={PILL}>{step(aside)}</span>
    </nav>
  )
}
