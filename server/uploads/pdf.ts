import { readFile } from 'node:fs/promises'
import { listAttachments, saveAttachment } from '../attachments/store'
import { AppError, stopIfCancelled } from '../lib/errors'

const maxBytes = 512 * 1024 * 1024
const limit = () => new AppError('too_large', 'Keep the PDFs in this project under 512 MiB in total.', 413)

export function checkPdfUpload(name: string, bytes: number) {
  if (!/\.pdf$/i.test(name)) throw new AppError('bad_file', 'Choose a PDF file (.pdf).')
  if (bytes > maxBytes) throw limit()
}

export async function validatePdf(source: string) {
  const data = await readFile(source)
  if (!data.subarray(0, 1024).includes('%PDF-')) throw new AppError('bad_file', 'This file is not a PDF.')
  const { withPdf } = await import('../documents/extract')
  try {
    if (!data.subarray(-4096).includes('%%EOF')) throw new Error('Missing end marker')
    await withPdf(data, async doc => {
      for (let page = 1; page <= doc.numPages; page++) await doc.getPage(page)
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') {
      throw new AppError('bad_file', 'Remove the PDF password and try again.')
    }
    throw new AppError('bad_file', 'This PDF is damaged or incomplete. Try exporting it again.')
  }
}

// Serialize the check and rename so simultaneous uploads cannot exceed the
// project limit. Validate one document at a time to bound peak memory.
let pending = Promise.resolve()
export function storePdf(projectId: string, file: { id: string; name: string; bytes: number }, source: string, signal: AbortSignal) {
  const operation = pending.then(async () => {
    stopIfCancelled(signal)
    const saved = await listAttachments(projectId)
    const total = saved.reduce((sum, item) => sum + (item.type === 'application/pdf' ? item.bytes : 0), file.bytes)
    if (total > maxBytes) throw limit()
    await validatePdf(source)
    stopIfCancelled(signal)
    await saveAttachment(projectId, { ...file, type: 'application/pdf' }, source)
  })
  pending = operation.catch(() => undefined)
  return operation
}
