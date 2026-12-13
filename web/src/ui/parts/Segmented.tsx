import { useId, type KeyboardEvent } from 'react'
import { Button } from './Button'
import type { IconName } from './Icon'

interface SegmentItem<V extends string> {
  value: V
  icon?: IconName
  text?: string
  tip?: string
  kbd?: string
}

interface SegmentedProps<V extends string> {
  label: string
  items: SegmentItem<V>[]
  value: V
  onChange: (value: V) => void
  size?: 'md' | 'lg'
  role?: 'radio' | 'tab'
  fill?: boolean
  spread?: boolean
}

export function Segmented<V extends string>({ label, items, value, onChange, size = 'md', role = 'radio', fill = false, spread = false }: SegmentedProps<V>) {
  const group = useId()
  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const i = Math.max(
      0,
      items.findIndex((it) => it.value === value),
    )
    const j = (i + (e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length
    const next = items[j]
    if (!next) return
    onChange(next.value)
    const options = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(`[role="${role}"]`)
    options?.[j]?.focus()
  }
  return (
    <div
      role={role === 'tab' ? 'tablist' : 'radiogroup'}
      aria-label={label}
      className={`relative items-center gap-sp-0 rounded-md bg-field p-sp-0 ${fill ? 'flex min-w-0 flex-1' : spread ? 'flex min-w-0' : 'inline-flex flex-none'}`}
    >
      {items.map((it) => {
        const on = it.value === value
        return (
          <Button
            key={it.value}
            variant="segment"
            role={role}
            size={fill ? 'sm' : size === 'lg' ? 'lg' : 'md'}
            icon={it.icon ?? 'check'}
            lead={it.icon ? undefined : false}
            stretch={spread}
            label={it.text ? undefined : it.tip}
            tip={it.text ? it.tip : undefined}
            kbd={it.kbd}
            checked={on}
            indicator={group}
            tabIndex={on ? 0 : -1}
            onClick={() => {
              if (!on) onChange(it.value)
            }}
            onKeyDown={move}
          >
            {it.text}
          </Button>
        )
      })}
    </div>
  )
}
