import fs from 'node:fs/promises'
import path from 'node:path'
import { ATTACHMENT_ID } from '../../shared/attachments'
import type { ExtractedDocument } from '../../shared/docs-contract'
import type { DocumentsView, DocumentEvidence, DroppedFinding, DocumentPage } from '../../shared/types'
import { attachmentPath, removeAttachments } from '../attachments/store'
import { projectFile } from '../lib/paths'
import { writeAtomic } from '../lib/atomic-write'
import { readJsonOrNull } from '../lib/read-json'
import { invalidateProjectBytes } from '../lib/storage'
import { AppError } from '../lib/errors'

export function documentDir(id: string, docId: string) {
  if (!ATTACHMENT_ID.test(docId)) throw new AppError('bad_document', 'Invalid document ID.')
  return projectFile(id, 'documents/' + docId)
}

export function pdfPath(id: string, docId: string) {
  return path.join(documentDir(id, docId), 'original.pdf')
}

export async function importPdf(id: string, attachmentId: string) {
  const source = attachmentPath(id, attachmentId)
  const handle = await fs.open(source, 'r')
  try {
    const header = Buffer.alloc(5)
    await handle.read(header)
    if (header.toString() !== '%PDF-') throw new AppError('bad_pdf', 'Choose a PDF file.')
  } finally {
    await handle.close()
  }
  await fs.mkdir(documentDir(id, attachmentId), { recursive: true })
  await fs.copyFile(source, pdfPath(id, attachmentId))
  await removeAttachments(id, [attachmentId])
}

export async function saveDocument(id: string, doc: ExtractedDocument) {
  const dir = documentDir(id, doc.info.docId)
  // Keep the position index out of the manifest. Large bundles can exceed a JS string.
  for (const page of doc.pages) {
    await writeAtomic(path.join(dir, page.page + '.json'), JSON.stringify(page))
  }
}

export async function loadBundle(id: string, view: DocumentsView, signal?: AbortSignal) {
  const bundle: ExtractedDocument[] = []
  for (const { info } of view.documents) {
    if (!info) throw new AppError('unreadable', 'Wait for extraction to finish.')
    const dir = documentDir(id, info.docId)
    const pages: DocumentPage[] = []
    for (let n = 1; n <= info.pageCount; n++) {
      signal?.throwIfAborted()
      const page: DocumentPage = JSON.parse(await fs.readFile(path.join(dir, n + '.json'), 'utf8'))
      if (page.page !== n || page.docId !== info.docId) throw new AppError('unreadable', 'Invalid page index.')
      pages.push(page)
    }
    bundle.push({ info, pages })
  }
  return bundle
}

export function loadView(id: string) {
  return readJsonOrNull<DocumentsView>(projectFile(id, 'documents/index.json'))
}

export async function saveView(id: string, view: DocumentsView) {
  await writeAtomic(projectFile(id, 'documents/index.json'), JSON.stringify(view))
  invalidateProjectBytes(id)
}

// Cache only the last success, never page text or the raw model response.
interface CachedReading {
  key: string
  evidence: DocumentEvidence
  dropped: DroppedFinding[]
}
export function previousReading(id: string) {
  return readJsonOrNull<CachedReading>(projectFile(id, 'documents/last.json'))
}
export function rememberReading(id: string, cached: CachedReading) {
  return writeAtomic(projectFile(id, 'documents/last.json'), JSON.stringify(cached))
}
