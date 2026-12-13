import { useState, type ReactNode } from 'react'
import { Button } from './Button'
import { Icon, type IconName } from './Icon'
import { useEscapeLayer } from './layer'
import { Presence } from './motion/Presence'
import { SheetFrame } from './motion/SheetFrame'

interface SheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  label: string
  icon: IconName
  iconTone?: 'ai'
  title: string
  openLabel: string
  closeLabel: string
  actions?: ReactNode
  children: ReactNode
  foot?: ReactNode
  footShown?: boolean
  vanish?: boolean
  face?: string
}

export function Sheet({ open, onOpenChange, label, icon, iconTone, title, openLabel, closeLabel, actions, children, foot, footShown, vanish, face }: SheetProps) {
  useEscapeLayer(open, () => onOpenChange(false))
  const [seen, setSeen] = useState({ face, open })
  const [switched, setSwitched] = useState(false)
  if (seen.face !== face || seen.open !== open) {
    if (seen.face !== face) setSwitched(seen.open && open)
    setSeen({ face, open })
  }
  return (
    <SheetFrame
      open={open}
      onOpenChange={onOpenChange}
      label={label}
      grip={(h) => <Button variant="grip" icon="grip" label={open ? closeLabel : openLabel} expanded={open} onPointerDown={h.onPointerDown} onClick={h.onClick} />}
      head={
        <Presence key={face} show appear={switched} kind="slide" from="down">
          <div className="flex h-btn-lg items-center gap-sp-2 pr-sp-2 pl-sp-4">
            <div className="flex min-w-0 flex-1 items-center gap-sp-2 font-med text-ink">
              <Icon name={icon} className={iconTone === 'ai' ? 'text-ai' : ''} />
              <span className="min-w-0 truncate">{title}</span>
            </div>
            {actions}
            <Button icon="close" label={closeLabel} onClick={() => onOpenChange(false)} />
          </div>
        </Presence>
      }
      foot={foot}
      footShown={footShown}
      vanish={vanish}
    >
      <Presence key={face} show appear={switched} kind="slide" from="down">
        {children}
      </Presence>
    </SheetFrame>
  )
}
