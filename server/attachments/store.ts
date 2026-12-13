import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { extractText } from 'unpdf'
import { ATTACHMENT_ID, type Attachment, attachmentKind, attachmentRef, extensionOf, MAX_ATTACHMENTS } from '../../shared/attachments'
import type { AttachmentKind, AttachmentRef } from '../../shared/types'
import { AppError, notFound } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { invalidateProjectBytes } from '../lib/storage'


const DIR = 'attachments'
const fileOf = (projectId: string, id: string) => projectFile(projectId, `${DIR}/${id}`)
const metaOf = (projectId: string, id: string) => projectFile(projectId, `${DIR}/${id}.json`)

export async function saveAttachment(projectId: string, input: { id: string; name: string; type: string; bytes: number }, source: string): Promise<Attachment> {
  if (!ATTACHMENT_ID.test(input.id)) throw new AppError('bad_path', 'Invalid file path.', 400)
  const meta: Attachment = { ...input, kind: attachmentKind(input.name, input.type), at: new Date().toISOString() }
  const file = fileOf(projectId, input.id)
  await fs.mkdir(path.dirname(file), { recursive: true })
  try {
    await fs.rename(source, file)
    await fs.writeFile(metaOf(projectId, input.id), JSON.stringify(meta))
  } catch (error) {
    await fs.rm(file, { force: true }).catch(() => undefined)
    throw error
  }
  return meta
}

export async function readAttachment(projectId: string, id: string): Promise<Attachment | undefined> {
  if (!ATTACHMENT_ID.test(id)) return undefined
  try {
    const meta = JSON.parse(await fs.readFile(metaOf(projectId, id), 'utf8')) as Attachment
    await fs.access(fileOf(projectId, id))
    return { ...meta, id }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return undefined
    throw error
  }
}

export async function listAttachments(projectId: string): Promise<Attachment[]> {
  const names = await fs.readdir(projectFile(projectId, DIR)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [] as string[]
    throw error
  })
  const ids = names.filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)).filter(id => ATTACHMENT_ID.test(id))
  const found = await Promise.all(ids.map(id => readAttachment(projectId, id)))
  return found.filter((item): item is Attachment => Boolean(item)).sort((a, b) => b.at.localeCompare(a.at))
}

export async function resolveAttachments(projectId: string, ids: readonly string[] | undefined): Promise<AttachmentRef[]> {
  if (!ids?.length) return []
  const unique = [...new Set(ids)]
  if (unique.length > MAX_ATTACHMENTS) throw new AppError('too_many_attachments', `Attachment limit: ${MAX_ATTACHMENTS}.`)
  const found = await Promise.all(unique.map(id => readAttachment(projectId, id)))
  if (found.some(item => !item)) throw notFound('Attachment')
  return (found as Attachment[]).map(attachmentRef)
}

export async function removeAttachments(projectId: string, ids: readonly string[]): Promise<Attachment[]> {
  try {
    for (const id of new Set(ids)) {
      if (!ATTACHMENT_ID.test(id)) continue
      await fs.rm(fileOf(projectId, id), { force: true })
      await fs.rm(metaOf(projectId, id), { force: true })
    }
  } finally {
    invalidateProjectBytes(projectId)
  }
  return listAttachments(projectId)
}

export function attachmentPath(projectId: string, id: string): string {
  if (!ATTACHMENT_ID.test(id)) throw notFound('Attachment')
  return fileOf(projectId, id)
}


export const KIND_LABEL: Record<AttachmentKind, string> = {
  image: 'Image', video: 'Video', audio: 'Audio', doc: 'Document', sheet: 'Spreadsheet', other: 'File',
}

const TEXT_EXT = /^(?:txt|md|markdown|csv|tsv|json|jsonl|xml|html?|svg|ya?ml|toml|ini|srt|vtt|log|js|ts|tsx|jsx|css|py|rb|go|rs|java|c|h|cpp|sh)$/
const TEXT_TYPE = /^text\/|^application\/(?:json|xml|x-yaml|yaml|javascript)|\+xml$|\+json$/
const RASTER_EXT = /^(?:jpe?g|png|gif|webp|heic|heif|avif|bmp|tiff?)$/
const SNIFF_BYTES = 4096
const TEXT_READ_BYTES = 512 * 1024
const IMAGE_EDGE = 1568

export type ReadableContent =
  | { as: 'text'; text: string; truncated: boolean }
  | { as: 'image'; mimeType: 'image/jpeg'; data: string; width: number; height: number }
  | { as: 'none'; reason: string }

export function seenAsImage(meta: Attachment): boolean {
  const ext = extensionOf(meta.name)
  return meta.kind === 'image' && (RASTER_EXT.test(ext) || (!ext && meta.type !== 'image/svg+xml'))
}

function isTextual(meta: Attachment): boolean {
  return TEXT_EXT.test(extensionOf(meta.name)) || TEXT_TYPE.test(meta.type)
}

async function readHead(file: string, bytes: number): Promise<Buffer> {
  const handle = await fs.open(file, 'r')
  try {
    const buffer = Buffer.alloc(bytes)
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

function clip(text: string, max: number): { text: string; truncated: boolean } {
  const clean = text.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return clean.length > max ? { text: clean.slice(0, max), truncated: true } : { text: clean, truncated: false }
}

export async function readableContent(projectId: string, meta: Attachment, maxChars = 20_000): Promise<ReadableContent> {
  const file = attachmentPath(projectId, meta.id)
  const ext = extensionOf(meta.name)
  try {
    if (ext === 'pdf' || meta.type === 'application/pdf') {
      const data = new Uint8Array(await fs.readFile(file))
      const { text } = await extractText(data, { mergePages: true })
      const body = clip(text.replace(/[ \t　]+/g, ' '), maxChars)
      return body.text ? { as: 'text', ...body } : { as: 'none', reason: 'No text found. This may be an image-only PDF.' }
    }
    if (seenAsImage(meta)) {
      const { data, info } = await sharp(file, { limitInputPixels: 100_000_000 })
        .rotate()
        .resize({ width: IMAGE_EDGE, height: IMAGE_EDGE, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer({ resolveWithObject: true })
      return { as: 'image', mimeType: 'image/jpeg', data: data.toString('base64'), width: info.width, height: info.height }
    }
    if (isTextual(meta)) {
      const head = await readHead(file, Math.min(meta.bytes, TEXT_READ_BYTES))
      if (head.subarray(0, SNIFF_BYTES).includes(0)) return { as: 'none', reason: 'Could not read as text.' }
      const body = clip(head.toString('utf8'), maxChars)
      return { as: 'text', text: body.text, truncated: body.truncated || meta.bytes > TEXT_READ_BYTES }
    }
  } catch {
    return { as: 'none', reason: 'Could not extract content. The file may be corrupt or encrypted.' }
  }
  return { as: 'none', reason: `${KIND_LABEL[meta.kind]} content unavailable. Only the name and type are available.` }
}
