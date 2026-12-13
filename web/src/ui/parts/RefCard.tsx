import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './Button'
import { Icon, type IconName } from './Icon'
import { TINT } from './motion/tint'

export type RefSource = 'youtube' | 'design' | 'web' | 'image' | 'video'

const SOURCE_ICON: Record<RefSource, IconName> = { youtube: 'youtube', design: 'hub', web: 'globe', image: 'image', video: 'film' }
const SOURCE_TINT: Partial<Record<RefSource, string>> = { youtube: 'text-art-vermilion', design: 'text-accent-hi', web: 'text-art-sky' }

const ON_ART = 'absolute bg-kind-bg text-on-art'
const PICTURE = 'absolute inset-0 block size-full object-cover'

interface RefCardProps {
  title: string
  source: RefSource
  sourceText: string
  href?: string
  picture?: string
  video?: string
  duration?: string
  playable?: boolean
  by: 'user' | 'ai'
  tags?: ReactNode
  host?: string
  selected?: boolean
  dim?: boolean
  mark?: ReactNode
  onRemove: () => void
}

export function RefCard({ title, source, sourceText, href, picture, video, duration, playable, by, tags, host, selected, dim, mark, onRemove }: RefCardProps) {
  const { t } = useTranslation()
  const [broken, setBroken] = useState(false)
  let art: ReactNode = (
    <span className="absolute inset-0 grid place-items-center text-ink-3">
      <Icon name={SOURCE_ICON[source]} size="lg" />
    </span>
  )
  let shown = true
  if (picture && !broken) art = <img src={picture} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false} onError={() => setBroken(true)} className={PICTURE} />
  else if (video) art = <video src={video} muted playsInline preload="metadata" className={PICTURE} />
  else shown = false

  let surface = by === 'ai' ? 'bg-hover' : 'bg-raised'
  if (selected) surface = 'bg-sel'
  const name = <span className="text-12 leading-snug font-med break-words text-ink">{title}</span>

  return (
    <div role="group" aria-label={title} className={`relative flex min-w-0 flex-col overflow-hidden rounded-md ${surface} ${dim ? 'opacity-36' : 'opacity-100'} ${TINT}`}>
      <div className="relative aspect-video flex-none overflow-hidden bg-well">
        {art}
        <span className={`${ON_ART} top-sp-1 left-sp-1 flex h-badge items-center gap-sp-0 rounded-pill pr-sp-1 pl-sp-0 text-11 leading-none backdrop-blur-[var(--sz-blur)]`}>
          <Icon name={SOURCE_ICON[source]} size="xs" className={SOURCE_TINT[source] ?? ''} />
          <span>{sourceText}</span>
        </span>
        {duration ? <span className={`${ON_ART} right-sp-1 bottom-sp-1 rounded-xs px-sp-1 text-11 leading-snug tabular-nums`}>{duration}</span> : null}
        {playable && shown ? (
          <span aria-hidden="true" className={`${ON_ART} pointer-events-none top-1/2 left-1/2 grid size-btn-sm -translate-1/2 place-items-center rounded-pill`}>
            <Icon name="play" size="sm" />
          </span>
        ) : null}

        <span className="absolute top-sp-1 right-sp-1 flex">
          <Button icon="close" lead={<Icon name="close" size="xs" />} size="sm" tone="art" label={t('refs.remove', { name: title })} onClick={onRemove} />
        </span>
      </div>
      <div className="flex min-w-0 flex-col gap-sp-1 p-sp-2">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className="min-w-0 hover:underline">
            {name}
          </a>
        ) : (
          name
        )}
        <span className="flex min-w-0 flex-wrap items-center gap-sp-1 text-11 leading-snug text-ink-3">
          {mark}
          {by === 'ai' ? (
            <span className="flex items-center gap-sp-0 whitespace-nowrap text-ai">
              <Icon name="sparkle" size="xs" />
              <span>{t('refs.ai')}</span>
            </span>
          ) : (
            <span className="flex items-center gap-sp-0 whitespace-nowrap">
              <Icon name="account" size="xs" />
              <span>{t('refs.mine')}</span>
            </span>
          )}
          {host ? <span className="min-w-0 break-all">{host}</span> : null}
        </span>
        {tags}
      </div>
    </div>
  )
}
