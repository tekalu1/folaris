import { untitledDocument } from '../../shared/document-title'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { SCRIPT, isFormat } from '../../shared/style'
import { createProjectDir, deleteProject, projectView, readArtifact, writeStartError } from '../artifacts/index'
import { newProjectId } from '../lib/beats'
import { AppError, userMessageOf } from '../lib/errors'
import { DATA_DIR } from '../lib/paths'
import { listChats, readEvents } from '../chat/store'
import { requestPlan } from '../chat/plan'
import { assertVoiceKnown, setBrief } from '../tools/brief'
import { writeAtomic } from '../lib/atomic-write'
import type { UserRecord } from '../local-user'
import type { Chat, Format, ProjectView, WorkKind } from '../../shared/types'

interface Creation {
  id: string
  fingerprint: string
  phase: 'allocated' | 'ready' | 'finished'
  ownerId?: string
  // Records written by earlier versions may also carry `counted` (the month a
  // video was counted against a video quota). It is not read.
}
const locks = new Map<string, Promise<unknown>>()

async function requestSent(id: string): Promise<boolean> {
  for (const chat of await listChats(id)) {
    if ((await readEvents(id, chat.id)).some((e) => e.type === 'user')) return true
  }
  return false
}
async function write(file: string, value: unknown): Promise<void> {
  await writeAtomic(file, JSON.stringify(value))
}

export async function createVideo(
  body: Record<string, unknown>,
  owner: UserRecord,
): Promise<{ project: ProjectView; chat?: Chat }> {
  const ownerId = owner.id
  const theme = typeof body.theme === 'string' ? body.theme.trim() : ''
  const askedKind = body.kind
  const kind: WorkKind | undefined = askedKind === 'studio' || askedKind === 'short' ? askedKind : undefined
  if (body.format !== undefined && !isFormat(body.format)) throw new AppError('bad_format', 'Choose 9:16, 16:9, 1:1 or 4:5.')
  const format: Format | undefined = isFormat(body.format) ? body.format : undefined
  const input = {
    theme,
    targetSec: typeof body.targetSec === 'number' ? body.targetSec : SCRIPT.defaultTargetSec,
    voiceId: typeof body.voiceId === 'string' ? body.voiceId : undefined,
      speed: typeof body.speed === 'number' ? body.speed : undefined,
      audience: typeof body.audience === 'string' ? body.audience : undefined,
      angle: typeof body.angle === 'string' ? body.angle : undefined,
      tone: typeof body.tone === 'string' ? body.tone : undefined,
    title: typeof body.title === 'string' && body.title.trim() ? body.title : theme ? undefined : untitledDocument,
    kind,
    format,
  }
  const start = body.start === true
  const requestId = typeof body.requestId === 'string' ? body.requestId : ''
  if (start && !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) throw new AppError('bad_request_id', 'Try starting again.')
  const key = `${ownerId}:${requestId || crypto.randomUUID()}`
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ ...input, start })).digest('hex')
  const requestHash = crypto.createHash('sha256').update(key).digest('hex')
  const file = path.join(DATA_DIR, 'create-requests', `${requestHash}.json`)
  const execute = async () => {
    // What can be checked without writing anything is checked first, so a
    // request that was never going to make a video leaves nothing behind.
    await assertVoiceKnown(input.voiceId)
    let record: Creation
    try { record = JSON.parse(await fs.readFile(file, 'utf8')) as Creation }
    catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      // Asked before anything is written, so a refused request leaves no file behind.
      record = { id: newProjectId(), fingerprint, phase: 'allocated', ownerId }
      await write(file, record)
    }
    if (record.ownerId !== ownerId) throw new AppError('request_conflict', 'Try starting again.', 409)
    if (record.fingerprint !== fingerprint) throw new AppError('request_conflict', 'Inputs have changed. Start a new request.', 409)
    const id = record.id
    if (record.phase === 'allocated') {
      try {
        await createProjectDir(id, ownerId)
        if (!(await readArtifact(id, 'brief'))) await setBrief({ projectId: id }, input, { allowEmptyTheme: true })
      } catch (err) {
        if (!(await readArtifact(id, 'brief').catch(() => null))) {
          // Nothing came to exist: every trace of the attempt goes — the
          // empty directory and this record — so failing on purpose cannot
          // pile up projects nobody can see.
          // (In the DB, deleting the video's row takes the request with it.)
          await deleteProject(id).catch(() => undefined)
          await fs.rm(file, { force: true }).catch(() => undefined)
        }
        throw err
      }
      record.phase = 'ready'
      await write(file, record)
    }
    if (record.phase === 'ready') {
      // A crash after the request was sent must not send it twice.
      if (start && !(await requestSent(id))) {
        try { await requestPlan(id, owner, { quiet: !theme }) }
        catch (err) { await writeStartError(id, userMessageOf(err)) }
      }
      record.phase = 'finished'
      await write(file, record)
    }
    const chat = start ? (await listChats(id))[0] : undefined
    return { project: await projectView(id), ...(chat ? { chat } : {}) }
  }
  const pending = (locks.get(key) ?? Promise.resolve()).then(execute, execute)
  locks.set(key, pending)
  try { return await pending } finally { if (locks.get(key) === pending) locks.delete(key) }
}
