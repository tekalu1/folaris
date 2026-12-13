import { useState } from 'react'
import { Icon, type IconName } from './Icon'
import { Presence } from './motion/Presence'
import { Pressable } from './motion/Pressable'
import { useTooltip } from './Tooltip'

const ON_ART = 'absolute top-sp-1 z-2 grid size-badge place-items-center rounded-pill [&_svg]:size-sp-3'
const PICTURE = 'absolute inset-0 block size-full object-cover'

interface ChoiceTileProps {
  n: number
  name: string
  note?: string
  picture?: string
  icon: IconName
  current: boolean
  marked?: string
  onSelect: () => void
  onPick?: () => void
}

export function ChoiceTile({ n, name, note, picture, icon, current, marked, onSelect, onPick }: ChoiceTileProps) {
  const [broken, setBroken] = useState(false)
  const { trigger, tip } = useTooltip(note)
  return (
    <>
      <Pressable
        ref={trigger.ref}
        type="button"
        paint="class"
        squeeze="none"
        aria-pressed={current}
        onClick={onSelect}
        onDoubleClick={onPick}
        onPointerEnter={trigger.onPointerEnter}
        onPointerLeave={trigger.onPointerLeave}
        onPointerDown={trigger.onPointerDown}
        onFocus={trigger.onFocus}
        onBlur={trigger.onBlur}
        className={`flex min-w-0 flex-col gap-sp-1 rounded-md p-sp-0 text-left ${current ? 'bg-sel' : 'hover:bg-hover'}`}
      >
        <span className="relative grid aspect-video w-full place-items-center overflow-hidden rounded-sm bg-well text-ink-3">
          {picture && !broken ? <img src={picture} alt="" draggable={false} onError={() => setBroken(true)} className={PICTURE} /> : <Icon name={icon} />}
          <Presence show={Boolean(marked)} kind="pop" className={`${ON_ART} left-sp-1 bg-kind-bg text-on-art`}>
            <span role="img" aria-label={marked} className="grid place-items-center">
              <Icon name="pin" size="xs" />
            </span>
          </Presence>
          <Presence show={current} kind="pop" className={`${ON_ART} right-sp-1 bg-pri text-on-pri`}>
            <Icon name="check" size="xs" />
          </Presence>
        </span>
        <span className="flex min-w-0 items-baseline gap-sp-1 px-sp-0 pb-sp-0 text-11 leading-snug">
          <span className="flex-none text-ink-3 tabular-nums">{n}</span>
          <span className="min-w-0 break-words text-ink-2">{name}</span>
        </span>
      </Pressable>
      {tip}
    </>
  )
}

export function ChoiceMini({ picture, icon }: { picture?: string; icon: IconName }) {
  const [broken, setBroken] = useState(false)
  return (
    <span className="relative grid aspect-video w-cand-mini flex-none place-items-center overflow-hidden rounded-xs bg-well text-ink-3">
      {picture && !broken ? <img src={picture} alt="" draggable={false} onError={() => setBroken(true)} className={PICTURE} /> : <Icon name={icon} size="xs" />}
    </span>
  )
}
