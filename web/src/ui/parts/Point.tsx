import { Icon, type IconName } from './Icon'
import { Lift } from './motion/Lift'
import { Pressable } from './motion/Pressable'
import { TINT } from './motion/tint'

interface PointProps {
  icon: IconName
  title: string
  sub?: string
  on: boolean
  pinned: boolean
  onLight: () => void
  onRest: () => void
  onPin: () => void
}

export function Point({ icon, title, sub, on, pinned, onLight, onRest, onPin }: PointProps) {
  return (
    <Pressable
      type="button"
      paint="class"
      squeeze="none"
      aria-pressed={pinned}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') onLight()
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'touch') onRest()
      }}
      onFocus={onLight}
      onBlur={onRest}
      onClick={onPin}
      className={`flex w-full items-center gap-sp-3 rounded-lg py-sp-2 pr-sp-3 pl-sp-2 text-left text-ink ${on ? 'bg-hover' : 'hover:bg-hover'}`}
    >
      <Lift on={on}>
        <span className={`grid size-btn place-items-center rounded-pill ${TINT} ${on ? 'bg-pri text-on-pri' : 'bg-raised-2 text-ink-2'}`}>
          <Icon name={icon} size="sm" />
        </span>
      </Lift>
      <span className="flex min-w-0 flex-col gap-hair">
        <span className="text-14 leading-snug font-med">{title}</span>
        {sub ? <span className="text-12 leading-snug text-ink-3">{sub}</span> : null}
      </span>
    </Pressable>
  )
}
