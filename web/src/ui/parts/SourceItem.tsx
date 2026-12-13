import { useRef, useState, type KeyboardEventHandler, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './Button'
import { Icon } from './Icon'
import { Menu } from './Menu'
import { Presence } from './motion/Presence'
import { Pressable } from './motion/Pressable'
import { Swap } from './motion/Swap'
import { TINT } from './motion/tint'
import { useTooltip } from './Tooltip'

const BADGE_ICON = '[&_svg]:size-sp-3'
const PICTURE = 'absolute inset-0 block size-full object-cover'

interface SourceTileProps {
  name: string
  picture?: string
  video?: string
  length?: string
  made?: boolean
  checked: boolean
  frame?: 'wide' | 'square'
  onPick: () => void
}

export function SourceTile({ name, picture, video, length, made = false, checked, frame = 'wide', onPick }: SourceTileProps) {
  const { t } = useTranslation()
  const [broken, setBroken] = useState(false)
  const { trigger, tip } = useTooltip(name)

  let art: ReactNode = <Icon name={video || length ? 'film' : 'image'} />
  if (picture && !broken) art = <img src={picture} alt="" draggable={false} onError={() => setBroken(true)} className={PICTURE} />
  else if (video) art = <video src={video} muted playsInline preload="metadata" className={PICTURE} />

  return (
    <>
      <Pressable
        ref={trigger.ref}
        type="button"
        paint="class"
        squeeze="none"
        aria-label={t('source.use', { name })}
        aria-pressed={checked}
        onClick={onPick}
        onPointerEnter={trigger.onPointerEnter}
        onPointerLeave={trigger.onPointerLeave}
        onPointerDown={trigger.onPointerDown}
        onFocus={trigger.onFocus}
        onBlur={trigger.onBlur}
        className={`grid ${frame === 'square' ? 'aspect-square' : 'aspect-video'} w-full place-items-center overflow-hidden rounded-sm bg-well text-ink-3 hover:opacity-86`}
      >
        {art}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 rounded-[inherit] ${TINT} ${checked ? 'shadow-[inset_0_0_0_var(--sz-ring)_var(--c-ink)]' : ''}`}
        />
        {length ? (
          <span className={`absolute bottom-sp-1 left-sp-1 flex items-center gap-sp-0 rounded-xs bg-kind-bg px-sp-1 text-11 leading-snug text-on-art tabular-nums ${BADGE_ICON}`}>
            <Icon name="film" size="xs" />
            <span>{length}</span>
          </span>
        ) : null}
        {made ? (
          <span className={`absolute top-sp-1 left-sp-1 grid size-badge place-items-center rounded-pill bg-kind-bg text-on-art ${BADGE_ICON}`}>
            <Icon name="sparkle" size="xs" />
          </span>
        ) : null}
        <Presence show={checked} kind="pop" className={`absolute top-sp-1 right-sp-1 grid size-badge place-items-center rounded-pill bg-pri text-on-pri ${BADGE_ICON}`}>
          <Icon name="check" size="xs" />
        </Presence>
      </Pressable>
      {tip}
    </>
  )
}

interface SourceRowProps {
  name: string
  from: 'find' | 'make' | 'up'
  length?: string
  checked: boolean
  playing: boolean
  canListen: boolean
  meta?: string
  removal?: { locked: boolean; onRemove: () => void }
  onPick: () => void
  onListen: () => void
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>
  tabIndex?: number
}

const FROM_ICON = { find: 'music', make: 'sparkle', up: 'file' } as const

export function SourceRow({ name, from, length, checked, playing, canListen, meta, removal, onPick, onListen, onKeyDown, tabIndex }: SourceRowProps) {
  const { t } = useTranslation()
  const [menu, setMenu] = useState(false)
  const more = useRef<HTMLButtonElement | null>(null)
  return (
    <div className={`flex items-center gap-sp-1 rounded-md p-sp-0 ${TINT} ${checked ? 'bg-sel' : 'hover:bg-hover'}`}>
      <Button
        icon="play"
        size="sm"
        label={t('source.listen', { name })}
        disabled={!canListen}
        onClick={onListen}
        lead={
          <Swap
            active={playing ? 'pause' : 'play'}
            items={[
              { key: 'play', node: <Icon name="play" size="sm" /> },
              { key: 'pause', node: <Icon name="pause" size="sm" /> },
            ]}
          />
        }
      />
      <Pressable
        type="button"
        role="radio"
        aria-checked={checked}
        paint="class"
        squeeze="none"
        tabIndex={tabIndex}
        onClick={onPick}
        onKeyDown={onKeyDown}
        className="flex min-h-btn min-w-0 flex-1 items-center gap-sp-2 rounded-sm px-sp-2 text-left text-13 text-ink"
      >
        <Icon name={FROM_ICON[from]} size="xs" className="text-ink-3" />
        <span className="flex min-w-0 flex-1 flex-col py-sp-1">
          <span className="leading-snug break-words">{name}</span>
          {meta ? <span className="text-11 leading-snug text-ink-3 tabular-nums">{meta}</span> : null}
        </span>
        {length ? <span className="flex-none text-11 text-ink-3 tabular-nums">{length}</span> : null}
        <span className={`flex flex-none text-accent ${TINT} ${checked ? 'opacity-100' : 'opacity-0'}`}>
          <Icon name="check" size="xs" />
        </span>
      </Pressable>
      {removal ? (
        <>
          <Button ref={more} icon="more" size="sm" tone="ghost" label={t('source.more', { name })} popup="menu" expanded={menu} onClick={() => setMenu((on) => !on)} />
          <Menu
            open={menu}
            onClose={() => setMenu(false)}
            anchor={more}
            label={t('source.more', { name })}
            align="end"
            items={[
              {
                key: 'remove',
                icon: 'trash',
                label: t('source.remove'),
                disabled: removal.locked,
                below: removal.locked ? <span className="text-11 text-ink-3">{t('source.removeUsed')}</span> : undefined,
                onSelect: removal.onRemove,
              },
            ]}
          />
        </>
      ) : null}
    </div>
  )
}
