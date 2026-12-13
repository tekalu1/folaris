import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { extensionOf, formatBytes } from '@shared/attachments'
import type { AttachmentKind } from '@shared/types'
import { Button } from './Button'
import { Icon, type IconName } from './Icon'
import { TINT } from './motion/tint'

// i18n-dynamic: attach.kind.

const KIND_ICON: Record<AttachmentKind, IconName> = {
  image: 'image',
  video: 'film',
  audio: 'music',
  doc: 'file',
  sheet: 'grid',
  other: 'file',
}

export interface AttachmentCardProps {
  name: string
  kind: AttachmentKind
  bytes?: number
  src?: string
  video?: string
  state?: 'sending' | 'failed'
  progress?: number
  error?: string
  href?: string
  onRemove?: () => void
}

const CARD = 'relative flex w-att-w max-w-full items-center gap-sp-2 rounded-md bg-raised-2 p-sp-1 text-ink'
const PICTURE = 'absolute inset-0 block size-full object-cover'

export function AttachmentCard({ name, kind, bytes, src, video, state, progress = 0, error, href, onRemove }: AttachmentCardProps) {
  const { t } = useTranslation()
  const [broken, setBroken] = useState(false)
  const ext = extensionOf(name).toUpperCase()
  const picture = src && !broken
  let meta: string
  if (state === 'sending') meta = t('attach.sending', { percent: Math.round(progress * 100) })
  else if (state === 'failed') meta = error || t('attach.failed')
  else meta = [t(`attach.kind.${kind}`), ext, bytes === undefined ? '' : formatBytes(bytes)].filter(Boolean).join(' · ')

  let art: ReactNode = <Icon name={KIND_ICON[kind]} size="sm" />
  if (picture) art = <img src={src} alt="" onError={() => setBroken(true)} className={PICTURE} />
  else if (video) art = <video src={video} muted playsInline preload="metadata" className={PICTURE} />

  const body = (
    <>
      <span className={`relative grid size-att flex-none place-items-center overflow-hidden rounded-sm bg-well text-ink-3 ${TINT} ${state === 'sending' ? 'opacity-50' : ''}`}>
        {art}
        {kind === 'video' && (picture || video) ? (
          <span className="absolute top-1/2 left-1/2 grid size-badge -translate-1/2 place-items-center rounded-pill bg-kind-bg text-on-art [&>svg]:size-sp-2">
            <Icon name="play" size="xs" />
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col leading-snug">
        <span className="truncate text-12">{name}</span>
        <span className={`truncate text-11 ${state === 'failed' ? 'text-ink-2' : 'text-ink-3'}`}>{meta}</span>
      </span>
    </>
  )

  if (href) {
    return (
      <a href={href} download={name} aria-label={t('attach.save', { name })} className={`${CARD} ${TINT} hover:bg-btn-hi`}>
        {body}
      </a>
    )
  }
  return (
    <div role="group" aria-label={name} className={CARD}>
      {body}
      {onRemove ? <Button icon="close" lead={<Icon name="close" size="xs" />} size="sm" label={t('attach.remove', { name })} onClick={onRemove} className="self-start" /> : null}
    </div>
  )
}
