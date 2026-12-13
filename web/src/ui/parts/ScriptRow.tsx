import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import { MediaArt } from './MediaArt'
import { Pressable } from './motion/Pressable'
import { Spin } from './motion/Spin'
import { TINT } from './motion/tint'

interface SceneRowProps {
  picture?: string
  videoSrc?: string
  video?: boolean
  busy?: boolean
  name: string
  time: string
  badge?: ReactNode
  text?: string
  caption?: string
  current: boolean
  editing?: boolean
  compact: boolean
  onSelect: () => void
  tool?: ReactNode
}

export function SceneRow({ picture, videoSrc, video, busy, name, time, badge, text, caption, current, editing = false, compact, onSelect, tool }: SceneRowProps) {
  return (
    <div className={`group relative rounded-sm ${TINT} ${current || editing ? 'bg-sel' : 'hover:bg-hover'}`}>
      <Pressable
        type="button"
        paint="class"
        squeeze="none"
        aria-current={current ? 'true' : undefined}
        onClick={onSelect}
        className={`flex w-full min-w-0 items-start rounded-sm text-left ${compact ? 'gap-sp-2' : 'gap-sp-3 pr-[calc(var(--sz-btn-sm)+var(--sp-3))]'}`}
      >
        <span className={`relative grid aspect-[9/16] flex-none place-items-center overflow-hidden rounded-sm bg-well text-ink-3 ${compact ? 'w-[calc(26*var(--sz-hair))]' : 'w-[calc(52*var(--sz-hair))]'}`}>
          <MediaArt
            src={videoSrc ?? picture}
            video={Boolean(videoSrc)}
            className="absolute inset-0 size-full object-cover"
            fallback={<Icon name="image" size="xs" />}
          />
          {busy ? (
            <span className="absolute inset-0 grid place-items-center text-on-art">
              <Spin>
                <Icon name="spinner" size="sm" />
              </Spin>
            </span>
          ) : null}
          {video && !compact ? (
            <span className="absolute top-sp-1 left-sp-1 grid size-badge place-items-center rounded-xs bg-kind-bg text-on-art">
              <Icon name="film" size="2xs" />
            </span>
          ) : null}
        </span>
        <span className={`flex min-w-0 flex-1 flex-col gap-sp-0 ${compact ? 'py-sp-0' : 'py-sp-2'}`}>
          <span className={`flex min-w-0 flex-wrap items-center text-11 text-ink-3 tabular-nums ${compact ? 'min-h-btn-sm gap-x-sp-1 pr-[calc(2*var(--sz-btn-sm))]' : 'gap-x-sp-2'}`}>
            {badge}
            <span className={`font-med ${TINT} ${current ? 'text-accent' : 'text-ink-2'}`}>{name}</span>
            <span>{time}</span>
          </span>
          {text ? <span className={`leading-snug break-words text-ink ${compact ? 'pb-sp-1 text-12' : 'text-13'}`}>{text}</span> : null}
          {caption && !compact ? (
            <span className="flex min-w-0 items-start gap-sp-1 text-12 leading-snug text-ink-3">
              <Icon name="caption" size="xs" className="mt-sp-0 flex-none" />
              <span className="min-w-0 break-words">{caption}</span>
            </span>
          ) : null}
        </span>
      </Pressable>
      {tool ? (
        <span
          className={`absolute flex ${TINT} ${
            compact ? 'top-0 right-0' : `top-1/2 right-sp-2 -translate-y-1/2 ${current ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'}`
          }`}
        >
          {tool}
        </span>
      ) : null}
    </div>
  )
}

interface TrackRowProps {
  icon: IconName
  kind: string
  name: string
  meta?: string
  label: string
  action?: IconName
  editing?: boolean
  busy?: boolean
  onEdit: () => void
}

export function TrackRow({ icon, kind, name, meta, label, action = 'pencil', editing = false, busy = false, onEdit }: TrackRowProps) {
  return (
    <Pressable
      type="button"
      paint="class"
      squeeze="none"
      aria-label={label}
      aria-busy={busy || undefined}
      onClick={onEdit}
      className={`flex min-h-wk-sub w-full min-w-0 items-center gap-sp-2 rounded-md bg-raised px-sp-3 py-sp-1 text-left text-13 text-ink-2 hover:bg-raised-2 hover:text-ink ${
        editing ? 'shadow-[inset_0_0_0_var(--sz-ring)_var(--c-accent)]' : ''
      }`}
    >
      {busy ? (
        <Spin>
          <Icon name="spinner" size="sm" />
        </Spin>
      ) : (
        <Icon name={icon} size="sm" className="flex-none" />
      )}
      <span className="flex-none font-med text-ink">{kind}</span>
      <span className="min-w-0 flex-1 leading-snug break-words">{name}</span>
      {meta ? <span className="flex-none text-11 whitespace-nowrap text-ink-3 tabular-nums">{meta}</span> : null}
      <span className="flex flex-none text-ink-3">
        <Icon name={action} size="xs" />
      </span>
    </Pressable>
  )
}

export function LockedRow({ name, content, time, badge, hint, compact, active, onSelect }: {
  name: string
  content: string
  time: string
  badge: string
  hint: string
  compact: boolean
  active: boolean
  onSelect: () => void
}) {
  return (
    <Pressable paint="class" squeeze="none" type="button" aria-pressed={active} onClick={onSelect}
      className={`ml-sp-2 flex flex-wrap items-center gap-sp-1 rounded-sm p-sp-2 text-left text-12 text-ink-2 hover:bg-hover ${active ? 'bg-hover ring-1 ring-inset ring-ink-3' : ''}`}>
      <Icon name="lock" size="xs" />
      <span className="max-w-full truncate">{name}</span>
      <span className={compact ? 'order-last w-full truncate font-med text-ink' : 'min-w-0 flex-1 truncate font-med text-ink'}>{content}</span>
      <span className="tabular-nums">{time}</span>
      <span className="rounded-sm bg-panel px-sp-1 text-ink-3">{badge}</span>
      {active && <span role="status" className="order-last w-full text-ink">{hint}</span>}
    </Pressable>
  )
}
