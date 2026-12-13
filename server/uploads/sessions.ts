import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { UserRecord } from '../local-user'
import { UPLOAD_CHUNK_BYTES, unreadableMessage, type UploadJobView, type UploadSession } from '../../shared/storage'
import { ownsProject } from '../local-user'
import { readArtifact } from '../artifacts/store'
import { runLedgerOp } from '../ops/execute'
import { checkPdfUpload, storePdf } from './pdf'
import { AppError, notFound, stopIfCancelled } from '../lib/errors'
import { DATA_DIR, projectFile } from '../lib/paths'
import { tryUploadConvertSlot, waitUploadConvertSlot } from '../lib/render-slot'
import { invalidateProjectBytes } from '../lib/storage'
import { convertUpload, inspectUpload } from './convert'

interface Session {
  view: UploadSession
  owner: string
  projectId: string
  beatId?: string
  purpose: 'media' | 'attachment'
  kind: UploadJobView['kind']
  name: string
  abort: AbortController
  busy?: Promise<void>
  writing?: Promise<unknown>
  timer?: ReturnType<typeof setTimeout>
}

const sessions = new Map<string, Session>()
const closingProjects = new Set<string>()
const staging = path.join(DATA_DIR, 'upload-parts')
const sourceOf = (id: string) => path.join(staging, id + '.part')
const expiryMs = 24 * 60 * 60 * 1000

function renew(session: Session): void {
  if (session.timer) clearTimeout(session.timer)
  session.timer = setTimeout(() => {
    if (session.writing || session.view.state === 'waiting' || session.view.state === 'converting') {
      renew(session)
      return
    }
    sessions.delete(session.view.id)
    void fs.rm(sourceOf(session.view.id), { force: true }).catch(() => undefined)
  }, expiryMs)
  session.timer.unref()
}

/** The process owns this directory. Only unfinished incoming files live here. */
export async function clearAbandonedUploadParts(): Promise<void> {
  const entries = await fs.readdir(staging).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  await Promise.all(entries.filter(name => /^[\da-f-]{36}\.(?:part|jpg|mp4)$/.test(name)).map(name =>
    fs.rm(path.join(staging, name), { force: true }),
  ))
}

export async function beginUpload(user: UserRecord, input: Record<string, unknown>): Promise<UploadSession> {
  const { projectId, size } = input
  if (typeof projectId !== 'string' || !await ownsProject(user, projectId)) throw notFound('Video')
  const beatId = typeof input.beatId === 'string' ? input.beatId : undefined
  const purpose = input.purpose === 'attachment' ? 'attachment' : 'media'
  if (purpose === 'attachment' && beatId) throw new AppError('bad_upload', 'Attach PDFs to the project, not a scene.')
  if (beatId && !(await readArtifact(projectId, 'beats'))?.body.beats.some(beat => beat.id === beatId)) throw notFound('Scene')
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1 || typeof input.name !== 'string') {
    throw new AppError('bad_upload', 'Choose a non-empty file.')
  }
  const name = input.name.split(/[\\/]/).pop()!.trim().slice(0, 255) || 'file'
  if (purpose === 'attachment') checkPdfUpload(name, size)
  if (closingProjects.has(projectId) || !await ownsProject(user, projectId) || closingProjects.has(projectId)) {
    throw notFound('Video')
  }
  const id = randomUUID()
  const session: Session = {
    view: { id, offset: 0, size, state: 'receiving' }, owner: user.id, projectId, beatId,
    purpose,
    kind: 'unknown', name, abort: new AbortController(),
  }
  sessions.set(id, session)
  try {
    session.writing = fs.mkdir(staging, { recursive: true }).then(() => fs.writeFile(sourceOf(id), '', { flag: 'wx' }))
    await session.writing
    stopIfCancelled(session.abort.signal)
    renew(session)
    return { ...session.view }
  } catch (error) {
    sessions.delete(id)
    throw error
  } finally {
    delete session.writing
  }
}

/** Multipart compatibility for callers that predate resumable transfers. */
export async function receiveBeatImage(user: UserRecord, projectId: string, beatId: string, file: File): Promise<void> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new AppError('bad_file', 'Choose a PNG, JPG or WEBP image.')
  }
  let view = await beginUpload(user, { projectId, beatId, name: file.name, size: file.size })
  const session = ownedSession(user, view.id)
  session.kind = 'image'
  while (view.offset < view.size) {
    const chunk = file.slice(view.offset, view.offset + UPLOAD_CHUNK_BYTES)
    view = await appendUpload(user, view.id, view.offset, new Request('http://localhost', { method: 'PUT', body: chunk }))
  }
  await session.busy
  if (session.view.state === 'failed') throw new AppError('bad_file', session.view.error ?? unreadableMessage(file.name))
}

function ownedSession(user: UserRecord, id: string): Session {
  const session = sessions.get(id)
  if (!session || session.owner !== user.id || session.abort.signal.aborted) throw notFound('File')
  return session
}

export function uploadStatus(user: UserRecord, id: string): UploadSession {
  return { ...ownedSession(user, id).view }
}

export function uploadJobs(projectId: string): UploadJobView[] {
  return [...sessions.values()].flatMap(({ projectId: project, view, name, kind, purpose }) => {
    const { id, state, error, progress } = view
    return project === projectId && purpose === 'media' && (state === 'waiting' || state === 'converting' || state === 'failed')
      ? [{ id, name, kind, state, error, progress }]
      : []
  })
}

export async function deleteWithUploadsStopped(projectId: string, remove: () => Promise<void>): Promise<void> {
  if (closingProjects.has(projectId)) return
  closingProjects.add(projectId)
  try {
    for (const [id, session] of sessions) {
      if (session.projectId !== projectId) continue
      session.abort.abort()
      if (session.timer) clearTimeout(session.timer)
      sessions.delete(id)
      await Promise.allSettled([session.writing, session.busy])
      await fs.rm(sourceOf(id), { force: true })
    }
    await remove()
  } finally {
    closingProjects.delete(projectId)
  }
}

/** Check the PDF before publishing the original bytes as an attachment. */
async function finishAttachment(session: Session): Promise<void> {
  const { view, projectId, name, abort } = session
  const source = sourceOf(view.id)
  try {
    view.state = 'converting'
    stopIfCancelled(abort.signal)
    await storePdf(projectId, { id: view.id, name, bytes: view.size }, source, abort.signal)
  } catch (error) {
    view.state = 'failed'
    view.error = error instanceof AppError ? error.userMessage : 'Could not save the PDF. Check available disk space and try again.'
    delete view.progress
  } finally {
    await fs.rm(source, { force: true }).catch(() => undefined)
    invalidateProjectBytes(projectId)
    if (view.state === 'converting') {
      view.state = 'done'
      view.progress = 1
    }
    if (!abort.signal.aborted) renew(session)
  }
}

async function finish(session: Session): Promise<void> {
  if (session.purpose === 'attachment') return finishAttachment(session)
  const { view, projectId, beatId, name, abort } = session
  const source = sourceOf(view.id)
  let releaseSlot: (() => void) | undefined
  let target: string | undefined
  let file: string | undefined
  try {
    releaseSlot = tryUploadConvertSlot() ?? await waitUploadConvertSlot(abort.signal)
    view.state = 'converting'
    view.progress = 0
    const info = await inspectUpload(source, abort.signal)
    if (session.kind === 'image' && info.kind !== 'image') throw new Error('Expected image')
    session.kind = info.kind
    const ext = info.kind === 'image' ? 'jpg' : 'mp4'
    target = path.join(staging, view.id + '.' + ext)
    await convertUpload(source, target, info, abort.signal, ratio => { view.progress = ratio })
    stopIfCancelled(abort.signal)
    const rel = 'uploads/' + view.id + '.' + ext
    file = projectFile(projectId, rel)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.rename(target, file)
    const details = { name, durationSec: info.durationSec }
    await fs.writeFile(file + '.json', JSON.stringify(details))
    if (beatId) {
      await runLedgerOp({ projectId, userId: session.owner, tool: 'manual' }, 'images.replace', {
        beatId, file: rel, name, mediaType: info.kind === 'video' ? 'video' : 'image',
      })
    }
  } catch {
    if (file) {
      await fs.rm(file, { force: true }).catch(() => undefined)
      await fs.rm(file + '.json', { force: true }).catch(() => undefined)
    }
    view.state = 'failed'
    view.error = unreadableMessage(name)
    delete view.progress
  } finally {
    if (target) await fs.rm(target, { force: true }).catch(() => undefined)
    await fs.rm(source, { force: true }).catch(() => undefined)
    invalidateProjectBytes(projectId)
    releaseSlot?.()
    if (view.state === 'converting') {
      view.state = 'done'
      view.progress = 1
    }
    if (!abort.signal.aborted) renew(session)
  }
}

export async function appendUpload(user: UserRecord, id: string, offset: number, request: Request): Promise<UploadSession> {
  const session = ownedSession(user, id)
  const { view } = session
  if (session.writing) throw new AppError('upload_busy', 'Upload in progress.', 409)
  if (view.state !== 'receiving' || offset !== view.offset) return { ...view }
  if (!request.body) throw new AppError('bad_chunk', 'No file to upload.')
  const writing = writeChunk(session, offset, request.body)
  session.writing = writing
  try {
    return await writing
  } finally {
    delete session.writing
  }
}

async function writeChunk(session: Session, offset: number, body: ReadableStream<Uint8Array>): Promise<UploadSession> {
  const { view, abort } = session
  const readChunk = body.getReader()
  const cancel = () => { void readChunk.cancel().catch(() => undefined) }
  abort.signal.addEventListener('abort', cancel, { once: true })
  try {
    const cap = Math.min(UPLOAD_CHUNK_BYTES, view.size - offset)
    let count = 0
    const file = await fs.open(sourceOf(view.id), 'r+')
    try {
      for (;;) {
        const { value, done } = await readChunk.read()
        stopIfCancelled(abort.signal)
        if (done) break
        if (count + value.byteLength > cap) throw new AppError('bad_chunk', 'Part of the upload is too large.', 413)
        let written = 0
        while (written < value.byteLength) {
          const result = await file.write(value, written, value.byteLength - written, offset + count + written)
          if (!result.bytesWritten) throw new Error('Upload write did not advance')
          written += result.bytesWritten
        }
        count += written
      }
      if (count === 0) throw new AppError('bad_chunk', 'No file to upload.')
    } catch (error) {
      await file.truncate(offset)
      throw error
    } finally {
      await file.close()
    }
    stopIfCancelled(abort.signal)
    view.offset = offset + count
    renew(session)
    if (view.offset === view.size) {
      view.state = 'waiting'
      session.busy = finish(session)
    }
    return { ...view }
  } finally {
    abort.signal.removeEventListener('abort', cancel)
    await readChunk.cancel().catch(() => undefined)
    readChunk.releaseLock()
  }
}

