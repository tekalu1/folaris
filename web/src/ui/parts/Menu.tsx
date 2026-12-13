import type { KeyboardEvent, ReactNode, RefObject } from 'react'
import { Button } from './Button'
import type { IconName } from './Icon'
import { Popover } from './Popover'

interface MenuItem {
  key: string
  icon: IconName
  label: string
  disabled?: boolean
  hint?: string
  below?: ReactNode
  popup?: 'dialog'
  onSelect: () => void
}

interface MenuProps {
  open: boolean
  onClose: () => void
  anchor: RefObject<HTMLElement | null>
  label: string
  items: MenuItem[]
  head?: ReactNode
  look?: 'list' | 'tiles'
  side?: 'below' | 'above'
  align?: 'start' | 'center' | 'end'
  id?: string
}

const SURFACE = { list: 'grid w-max min-w-tip-max grid-cols-1 gap-sp-0 rounded-md p-sp-1', tiles: 'flex gap-sp-1 rounded-lg p-sp-2' } as const

const KEYS = { list: { next: ['ArrowDown'], prev: ['ArrowUp'] }, tiles: { next: ['ArrowRight', 'ArrowDown'], prev: ['ArrowLeft', 'ArrowUp'] } } as const

const ITEM = '[role="menuitem"]:not(:disabled)'

export function Menu({ open, onClose, anchor, label, items, head, look = 'list', side = 'below', align = 'start', id }: MenuProps) {
  function move(e: KeyboardEvent<HTMLDivElement>) {
    const list = [...e.currentTarget.querySelectorAll<HTMLElement>(ITEM)]
    if (list.length === 0) return
    const at = list.indexOf(document.activeElement as HTMLElement)
    const keys = KEYS[look]
    let next: number | null = null
    if ((keys.next as readonly string[]).includes(e.key)) next = (at + 1) % list.length
    else if ((keys.prev as readonly string[]).includes(e.key)) next = (at - 1 + list.length) % list.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = list.length - 1
    if (next === null) return
    e.preventDefault()
    list[next].focus()
  }

  return (
    <Popover open={open} onClose={onClose} anchor={anchor} side={side} align={align} role="menu" label={label} id={id} focus={ITEM} className={SURFACE[look]} onKeyDown={move}>
      {head ? (
        <p role="none" className="max-w-tip-max px-sp-2 pt-sp-1 pb-sp-2 text-12 leading-snug break-all text-ink-3">
          {head}
        </p>
      ) : null}
      {items.map((item) => (
        <Button
          key={item.key}
          variant={look === 'tiles' ? 'tile' : 'menu'}
          role="menuitem"
          tabIndex={-1}
          icon={item.icon}
          disabled={item.disabled}
          trail={item.hint}
          below={item.below}
          popup={item.popup}
          onClick={() => {
            onClose()
            item.onSelect()
          }}
        >
          {item.label}
        </Button>
      ))}
    </Popover>
  )
}
