import type { ReactNode, RefObject } from 'react'
import { Icon, type IconName } from './Icon'
import { Popover } from './Popover'

interface DialogProps {
  open: boolean
  onClose: () => void
  anchor: RefObject<HTMLElement | null>
  icon: IconName
  title: string
  children?: ReactNode
  actions: ReactNode
  side?: 'below' | 'above'
  id?: string
}

export function Dialog({ open, onClose, anchor, icon, title, children, actions, side = 'above', id }: DialogProps) {
  return (
    <Popover open={open} onClose={onClose} anchor={anchor} side={side} align="center" role="dialog" label={title} id={id} trap className="flex w-lv-w flex-col gap-sp-3 rounded-lg p-sp-3">
      <div className="flex items-center gap-sp-2 text-13 font-med text-ink">
        <Icon name={icon} size="sm" />
        <span className="min-w-0">{title}</span>
      </div>
      {children}
      <div className="flex gap-sp-2 *:flex-1 *:justify-center">{actions}</div>
    </Popover>
  )
}
