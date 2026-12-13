import { Icon, type IconName } from './Icon'
import { Pressable } from './motion/Pressable'
import { TINT } from './motion/tint'

type NoticeLevel = 'info' | 'near' | 'full'

const ICON_TONE: Record<NoticeLevel, string> = { info: 'text-ink-3', near: 'text-warn', full: 'text-danger' }

interface NoticeProps {
  text: string
  icon?: IconName
  level?: NoticeLevel
  alert?: boolean
  onOpen?: () => void
}

export function Notice({ text, icon = 'info', level = 'info', alert = false, onOpen }: NoticeProps) {
  const body = (
    <>
      <span className={`mt-sp-0 flex-none ${ICON_TONE[level]}`}>
        <Icon name={icon} size="sm" />
      </span>
      <span className="min-w-0">{text}</span>
    </>
  )
  return (
    <p role={alert ? 'alert' : 'status'} className="flex max-w-full items-start gap-sp-2 self-start text-13 leading-snug text-ink-2">
      {onOpen ? (
        <Pressable
          type="button"
          paint="class"
          squeeze="none"
          aria-haspopup="dialog"
          onClick={onOpen}
          className="group/nt -m-sp-2 flex min-w-0 items-start gap-sp-2 rounded-md p-sp-2 text-left hover:bg-hover hover:text-ink"
        >
          {body}
          <Icon name="chevron" size="sm" className={`mt-sp-0 flex-none text-ink-4 group-hover/nt:text-ink-2 ${TINT}`} />
        </Pressable>
      ) : (
        body
      )}
    </p>
  )
}
