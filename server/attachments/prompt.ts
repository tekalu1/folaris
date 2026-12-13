import { formatBytes } from '../../shared/attachments'
import type { AttachmentRef } from '../../shared/types'
import { KIND_LABEL, readableContent, readAttachment, seenAsImage } from './store'

const PER_FILE_CHARS = 8_000
const TOTAL_CHARS = 24_000

export async function promptWithAttachments(projectId: string, message: string, refs: readonly AttachmentRef[]): Promise<string> {
  if (!refs.length) return message
  const lines: string[] = []
  const bodies: string[] = []
  let budget = TOTAL_CHARS
  for (const ref of refs) {
    const head = `- ${ref.name} (${KIND_LABEL[ref.kind]}·${formatBytes(ref.bytes)}·id: ${ref.id})`
    const meta = await readAttachment(projectId, ref.id)
    if (!meta) {
      lines.push(`${head}: Deleted.`)
      continue
    }
    if (seenAsImage(meta)) {
      lines.push(`${head}: Image. To view it, call attachments.read via call_op (attachmentId: ${ref.id}).`)
      continue
    }
    const content = await readableContent(projectId, meta, Math.max(1, Math.min(PER_FILE_CHARS, budget)))
    if (content.as === 'text' && content.text && budget > 0) {
      budget -= content.text.length
      const rest = content.truncated ? `(Excerpt only. For the full text call attachments.read via call_op (attachmentId: ${ref.id}))` : ''
      lines.push(`${head}: Text follows${rest}.`)
      bodies.push(`--- ${ref.name} text ---\n${content.text}\n--- End ---`)
    } else if (content.as === 'text') {
      lines.push(`${head}: Read via call_op with attachments.read (attachmentId: ${ref.id}).`)
    } else if (content.as === 'none') {
      lines.push(`${head}: ${content.reason}`)
    }
  }
  const said = message || '(Attachments only)'
  return [said, '', `[Attachments: ${refs.length}]`, ...lines, ...(bodies.length ? ['', ...bodies] : [])].join('\n')
}
