import { useId, type KeyboardEvent } from 'react'
import type { Format } from '../../types'
import { Icon, type IconName } from './Icon'
import { Pressable } from './motion/Pressable'
import { TINT } from './motion/tint'

interface OptionItem<V extends string> {
  value: V
  label: string
  icon?: IconName
  ratio?: Format
}

interface OptionTilesProps<V extends string> {
  label: string
  items: OptionItem<V>[]
  value: V
  onChange: (value: V) => void
  look: 'shape' | 'row'
}

const RATIO: Record<Format, string> = {
  '9:16': 'h-full aspect-[9/16]',
  '16:9': 'w-full aspect-[16/9]',
  '1:1': 'h-3/4 aspect-square',
  '4:5': 'h-5/6 aspect-[4/5]',
}

const GRID = { shape: 'grid grid-cols-4 gap-sp-2 max-sm:grid-cols-2', row: 'grid grid-cols-2 gap-sp-2 max-sm:grid-cols-1' } as const
const TILE = { shape: 'flex flex-col items-center justify-center gap-sp-2 px-sp-2 py-sp-3', row: 'flex items-center gap-sp-2 px-sp-3 py-sp-3 text-left' } as const

export function OptionTiles<V extends string>({ label, items, value, onChange, look }: OptionTilesProps<V>) {
  const group = useId()
  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    const forward = e.key === 'ArrowRight' || e.key === 'ArrowDown'
    if (!forward && e.key !== 'ArrowLeft' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const at = Math.max(
      0,
      items.findIndex((it) => it.value === value),
    )
    const to = (at + (forward ? 1 : items.length - 1)) % items.length
    const next = items[to]
    if (!next) return
    onChange(next.value)
    e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[to]?.focus()
  }
  return (
    <div role="radiogroup" aria-label={label} className={GRID[look]}>
      {items.map((it) => {
        const on = it.value === value
        return (
          <Pressable
            key={`${group}-${it.value}`}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            paint="class"
            squeeze="none"
            onClick={() => onChange(it.value)}
            onKeyDown={move}
            className={`min-w-0 rounded-md text-13 font-med ${TILE[look]} ${on ? 'bg-sel text-ink' : 'bg-field text-ink-2 hover:bg-hover'}`}
          >
            {look === 'shape' && it.ratio ? (
              <span aria-hidden="true" className="grid h-glyph w-glyph place-items-center text-ink-2">
                <span className={`block rounded-xs shadow-[inset_0_0_0_var(--sz-ring)_currentColor] ${RATIO[it.ratio]}`} />
              </span>
            ) : null}
            {look === 'row' && it.icon ? <Icon name={it.icon} size="md" /> : null}
            <span className="min-w-0 break-words tabular-nums">{it.label}</span>
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 rounded-[inherit] ${TINT} ${on ? 'shadow-[inset_0_0_0_var(--sz-ring)_var(--c-ink)]' : ''}`}
            />
          </Pressable>
        )
      })}
    </div>
  )
}
