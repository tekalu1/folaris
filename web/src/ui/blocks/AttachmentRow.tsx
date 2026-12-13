import { useTranslation } from 'react-i18next'
import { MAX_ATTACHMENTS } from '@shared/attachments'
import type { AttachmentRef } from '@shared/types'
import { fileUrl, thumbUrl } from '../../lib/api'
import type { AttachmentDraft } from '../../lib/useAttachments'
import { AttachmentCard } from '../parts/AttachmentCard'
import { PresenceList } from '../parts/motion/PresenceList'
import { tokenPx } from '../parts/motion/values'

const THUMB_CSS = tokenPx('sz-att')

function thumbable(ref: { kind: string; name: string }): boolean {
  return ref.kind === 'image' && !/\.svg$/i.test(ref.name)
}

function storedPicture(projectId: string, ref: { id: string; kind: string; name: string }): string | undefined {
  return thumbable(ref) ? thumbUrl(projectId, `attachments/${ref.id}`, THUMB_CSS) : undefined
}

interface AttachmentRowProps {
  projectId: string
  items: readonly AttachmentDraft[]
  onRemove: (key: string) => void
  pictures?: Readonly<Record<string, string>>
}

export function AttachmentRow({ projectId, items, onRemove, pictures }: AttachmentRowProps) {
  const { t } = useTranslation()
  return (
    <PresenceList
      className="flex flex-wrap gap-sp-1 empty:hidden"
      itemClassName="max-w-full"
      items={items.map((d) => ({
        key: d.key,
        node: (
          <AttachmentCard
            name={d.name}
            kind={d.kind}
            bytes={d.bytes}
            src={pictures?.[d.key] ?? (d.preview && d.kind === 'image' ? d.preview : d.id ? storedPicture(projectId, { ...d, id: d.id }) : undefined)}
            video={d.preview && d.kind === 'video' ? d.preview : undefined}
            state={d.state}
            progress={d.progress}
            error={d.overflow ? t('attach.tooMany', { max: MAX_ATTACHMENTS }) : d.error}
            onRemove={() => onRemove(d.key)}
          />
        ),
      }))}
    />
  )
}

interface MessageAttachmentsProps {
  projectId: string
  attachments: readonly AttachmentRef[]
  pictures?: Readonly<Record<string, string>>
}

export function MessageAttachments({ projectId, attachments, pictures }: MessageAttachmentsProps) {
  if (attachments.length === 0) return null
  return (
    <div className="flex max-w-11/12 flex-wrap justify-end gap-sp-1 self-end">
      {attachments.map((ref) => (
        <AttachmentCard
          key={ref.id}
          name={ref.name}
          kind={ref.kind}
          bytes={ref.bytes}
          src={pictures?.[ref.id] ?? storedPicture(projectId, ref)}
          href={fileUrl(projectId, `attachments/${ref.id}`)}
        />
      ))}
    </div>
  )
}
