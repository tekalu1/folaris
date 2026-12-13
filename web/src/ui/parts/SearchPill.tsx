import { useRef, type KeyboardEvent } from 'react'
import { Button } from './Button'
import { Icon } from './Icon'
import { Presence } from './motion/Presence'
import { Swap } from './motion/Swap'
import { TINT } from './motion/tint'
import { Widen } from './motion/Widen'
import { tokenPx } from './motion/values'

interface SearchPillProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  value: string
  onChange: (value: string) => void
  openLabel: string
  closeLabel: string
  fieldLabel: string
  placeholder?: string
  width: number
}

const FOCUS_RING = 'group-focus-within/search:shadow-[inset_0_0_0_var(--sz-hair)_var(--c-focus)]'

export function SearchPill({ open, onOpenChange, value, onChange, openLabel, closeLabel, fieldLabel, placeholder, width }: SearchPillProps) {
  const button = useRef<HTMLButtonElement | null>(null)
  const closed = tokenPx('sz-btn')

  function close() {
    onChange('')
    onOpenChange(false)
  }
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    if (value) {
      onChange('')
      return
    }
    close()
    button.current?.focus({ preventScroll: true })
  }

  return (
    <div className="relative size-btn flex-none">
      <Widen open={open} closed={closed} width={Math.max(closed, width)} surface="bg-raised-2" className="group/search absolute top-0 right-0 h-btn rounded-pill">
        <Presence show={open} kind="fade" className="absolute inset-y-0 right-btn left-0">
          <input
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            aria-label={fieldLabel}
            placeholder={placeholder}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            autoFocus
            className="size-full min-w-0 bg-transparent pr-sp-2 pl-sp-4 text-14 text-ink outline-none placeholder:text-ink-3 focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
        </Presence>
        <span aria-hidden="true" className={`pointer-events-none absolute inset-0 rounded-pill ${TINT} ${open ? FOCUS_RING : ''}`} />
      </Widen>
      <Button
        ref={button}
        icon="search"
        lead={
          <Swap
            active={open ? 'close' : 'search'}
            items={[
              { key: 'search', node: <Icon name="search" size="md" />, turn: -90 },
              { key: 'close', node: <Icon name="close" size="md" />, turn: 90 },
            ]}
          />
        }
        round
        label={open ? closeLabel : openLabel}
        className="absolute top-0 right-0"
        onClick={() => (open ? close() : onOpenChange(true))}
      />
    </div>
  )
}
