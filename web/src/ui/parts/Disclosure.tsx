import { useId, useState, type ReactNode } from 'react'
import { Icon } from './Icon'
import { Grow } from './motion/Grow'
import { Presence } from './motion/Presence'
import { Pressable } from './motion/Pressable'
import { TINT } from './motion/tint'
import { Turn } from './motion/Turn'

interface DisclosureProps {
  question: string
  children: ReactNode
}

export function Disclosure({ question, children }: DisclosureProps) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className={`rounded-lg ${TINT} ${open ? 'bg-panel' : ''}`}>
      <Pressable
        type="button"
        paint="class"
        squeeze="none"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((was) => !was)}
        className="flex min-h-qa-h w-full items-center gap-sp-3 rounded-lg p-sp-3 text-left text-14 font-med text-ink hover:bg-hover sm:px-sp-4"
      >
        <span className="min-w-0 flex-1">{question}</span>
        <span className="flex flex-none text-ink-3">
          <Turn on={open} angle={-90} rest={90}>
            <Icon name="chevron" size="sm" />
          </Turn>
        </span>
      </Pressable>
      <Grow>
        <Presence show={open} kind="fade">
          <div
            id={id}
            className="flex flex-col items-start gap-sp-1 px-sp-3 pb-sp-4 text-13 leading-body text-ink-2 sm:px-sp-4 [&>:not(p)]:mt-sp-2 [&>p]:[word-break:auto-phrase]"
          >
            {children}
          </div>
        </Presence>
      </Grow>
    </div>
  )
}
