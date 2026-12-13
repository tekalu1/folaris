import type { MouseEventHandler, ReactNode } from 'react'
import { Button } from './Button'
import { Icon, type IconName } from './Icon'
import { Swap } from './motion/Swap'

type PillState = 'off' | 'on' | 'suggested'

interface PillProps {
  icon: IconName
  children: ReactNode
  state?: PillState
  tip?: string
  disabled?: boolean
  onClick?: MouseEventHandler<HTMLButtonElement>
}

export function Pill({ icon, children, state = 'off', tip, disabled, onClick }: PillProps) {
  const active = state === 'on' ? 'check' : state === 'suggested' ? 'sparkle' : 'mark'
  return (
    <Button
      variant="tag"
      icon={icon}
      tone={state === 'suggested' ? 'ai' : 'plain'}
      pressed={state === 'on'}
      tip={state === 'suggested' ? tip : undefined}
      disabled={disabled}
      onClick={onClick}
      lead={
        <Swap
          className="size-icon-xs flex-none"
          active={active}
          items={[
            { key: 'mark', node: <Icon name={icon} size="xs" /> },
            { key: 'check', node: <Icon name="check" size="xs" />, turn: -45 },
            { key: 'sparkle', node: <Icon name="sparkle" size="xs" />, turn: 45 },
          ]}
        />
      }
    >
      {children}
    </Button>
  )
}

interface TagChipProps {
  children: string
  by: 'user' | 'ai'
  label: string
  removeLabel: string
  onRemove: () => void
}

export function TagChip({ children, by, label, removeLabel, onRemove }: TagChipProps) {
  return (
    <span role="group" aria-label={label} className="inline-flex min-h-pill-sm max-w-full items-center gap-sp-0 rounded-pill bg-field py-sp-0 pr-sp-1 pl-sp-2 text-11 leading-snug text-ink-2">
      <Icon name={by === 'ai' ? 'sparkle' : 'tag'} size="xs" className={`flex-none ${by === 'ai' ? 'text-ai' : 'text-ink-3'}`} />
      <span className="min-w-0 px-sp-0 break-all">{children}</span>
      <Button variant="badge" tone="ghost" icon="close" label={removeLabel} onClick={onRemove} />
    </span>
  )
}
