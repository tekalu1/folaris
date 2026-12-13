
import type { AttachmentKind, AttachmentRef } from './types'

export interface Attachment {
  id: string
  name: string
  kind: AttachmentKind
  type: string
  bytes: number
  at: string
}

export const ATTACHMENT_ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/

export const MAX_ATTACHMENTS = 20

const KIND_RULES: readonly { kind: AttachmentKind; ext: RegExp; type: RegExp }[] = [
  { kind: 'image', ext: /^(?:jpe?g|png|gif|webp|heic|heif|avif|svg|bmp|tiff?)$/, type: /^image\// },
  { kind: 'video', ext: /^(?:mp4|mov|webm|m4v|avi|mkv)$/, type: /^video\// },
  { kind: 'audio', ext: /^(?:mp3|m4a|wav|aac|flac|ogg|opus)$/, type: /^audio\// },
  { kind: 'sheet', ext: /^(?:csv|tsv|xlsx?|numbers|ods)$/, type: /spreadsheet|ms-excel|csv|tab-separated/ },
  { kind: 'doc', ext: /^(?:pdf|docx?|txt|md|pages|rtf|key|pptx?|odt)$/, type: /^text\/|^application\/pdf$|wordprocessing|msword|presentation/ },
]

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : ''
}

export function attachmentKind(name: string, type = ''): AttachmentKind {
  const ext = extensionOf(name)
  for (const rule of KIND_RULES) if (ext && rule.ext.test(ext)) return rule.kind
  const mime = type.toLowerCase()
  for (const rule of KIND_RULES) if (mime && rule.type.test(mime)) return rule.kind
  return 'other'
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function attachmentRef({ id, name, kind, bytes }: Attachment): AttachmentRef {
  return { id, name, kind, bytes }
}
