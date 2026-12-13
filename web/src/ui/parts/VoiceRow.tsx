import type { KeyboardEventHandler } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './Button'
import { Icon } from './Icon'
import { Level } from './motion/Level'
import { Presence } from './motion/Presence'
import { Pressable } from './motion/Pressable'
import { Swap } from './motion/Swap'
import { TINT } from './motion/tint'

const BARS = 14

interface VoiceRowProps {
  name: string
  description?: string
  checked: boolean
  playing: boolean
  onPick: () => void
  onListen?: () => void
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>
  tabIndex?: number
}

export function VoiceRow({ name, description, checked, playing, onPick, onListen, onKeyDown, tabIndex }: VoiceRowProps) {
  const { t } = useTranslation()
  return (
    <div className={`flex min-h-btn-lg items-center gap-sp-1 rounded-md pr-sp-2 pl-sp-1 hover:bg-hover ${TINT}`}>
      {onListen ? (
        <Button
          icon="play"
          size="sm"
          label={playing ? t('pencil.stopVoice', { name }) : t('pencil.listenVoice', { name })}
          onClick={onListen}
          lead={
            <Swap
              active={playing ? 'pause' : 'play'}
              items={[
                { key: 'play', node: <Icon name="playCircle" size="sm" /> },
                { key: 'pause', node: <Icon name="pause" size="sm" /> },
              ]}
            />
          }
        />
      ) : (
        <span className="flex size-btn-sm flex-none items-center justify-center text-ink-3">
          <Icon name="mic" size="sm" />
        </span>
      )}
      <Pressable
        type="button"
        role="radio"
        aria-checked={checked}
        paint="class"
        squeeze="none"
        tabIndex={tabIndex}
        onClick={onPick}
        onKeyDown={onKeyDown}
        className={`flex min-h-btn min-w-0 flex-1 items-center gap-sp-2 rounded-sm px-sp-1 text-left ${checked ? 'text-ink' : 'text-ink-2'}`}
      >
        <span className="flex min-w-0 flex-1 flex-col py-sp-1 leading-snug">
          <span className="text-13 font-med break-words">{name}</span>
          <span className="grid min-w-0 items-center">
            <span className={`col-start-1 row-start-1 min-w-0 text-11 break-words text-ink-3 ${TINT} ${playing ? 'opacity-0' : ''}`}>{description}</span>
            <Level on={playing} bars={BARS} className={`col-start-1 row-start-1 h-sp-3 max-w-[calc(var(--sz-lv-bar)*24)] ${TINT} ${playing ? '' : 'opacity-0'}`} />
          </span>
        </span>
        <Presence show={checked} kind="pop" className="flex flex-none text-ink">
          <Icon name="check" size="sm" />
        </Presence>
      </Pressable>
    </div>
  )
}
