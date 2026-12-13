import type { ReferencePolicyInput } from './reference-policy'
import type { LayoutEdit } from './reference-layout'
import type {
  ArtifactKind,
  ArtifactOf,
  Artifacts,
  CaptionLine,
  Chat,
  ChatEvent,
  Fact,
  MediaCandidate,
  MusicCue,
  MusicTrack,
  PlanMode,
  ProjectStatus,
  ProjectSummary,
  RunStage,
  Source,
  StudioProject,
  Voice,
} from '../types'
import type { Attachment } from '@shared/attachments'
import type { AttachmentRef, ClipKey, ClipKeys, DocumentsView, Format, ImageMakeOptions, Mark, ModelArt, MusicMakeOptions, ObjectGeneration, ObjectKind, ObjectWay, RenderParts, TextLook, TrackKind, VideoGenerateRequest, VideoJob, VideoOptions, WorkKind } from '@shared/types'
import { CAPTION_FONT_FILE } from '@shared/caption-font'
import i18next from 'i18next'

export interface HistoryChange {
  shortEdit?: boolean
  seq: number
  at: string
  actor: 'person' | 'ai'
  kind: 'edit' | 'undo' | 'redo' | 'restore'
  summary: string
  chatId?: string
  turnStartedAt?: number
  targetSeq?: number
  kept?: string[]
  targets?: string[]
  ops: { opId: string; tool: string; summary: string }[]
}
export interface HistoryView {
  undoSeq?: number
  redoSeq?: number
  changes: HistoryChange[]
  undoLabel?: string
  redoLabel?: string
  canUndo: boolean
  canRedo: boolean
  trimmed?: boolean
}
export interface HistoryAt {
  seq: number
  artifacts: Artifacts
}
export interface ChangeResult {
  summary: string
  seq: number
  kept?: string[]
}

export interface PlanDecision {
  action: 'propose' | 'confirm' | 'skip' | 'resume'
  planId?: string
  count?: number
  conditions?: string
  includeStats?: boolean
}

export interface ReferenceInput {
  url?: string
  attachmentId?: string
  clipId?: string
  kind?: 'image' | 'video'
  preview?: string
  title?: string
  durationSec?: number
}

export interface TrackInput {
  kind: TrackKind
  name?: string
  fromSec?: number
  toSec?: number
  index?: number
}

export type ClipEdit = Parameters<typeof import('@shared/clip-edit').editClip>[4]

export interface ClipChange {
  fromSec?: number | null
  toSec?: number | null
  x?: number
  y?: number
  w?: number
  opacity?: number
  gainDb?: number
  keys?: ClipKeys
  text?: string
  candidateId?: string
  attachmentId?: string
  videoId?: string
  musicId?: string
  object?: { candidateId?: string; attachmentId?: string; clip?: string | null; loop?: boolean; camera?: ModelArt['camera'] | null; light?: ModelArt['light'] | null }
  look?: Partial<TextLook>
}

export interface ClipInput extends ClipChange {
  fromSec: number
}

export interface TrackChange extends ClipChange {
  name?: string
  clipId?: string
}

export type BeatWork = 'image' | 'audio' | 'both'
export type BeatWay = 'auto' | 'generate' | 'web'

export type PatchResult = StudioProject | { kind?: ArtifactKind } | undefined

export function viewOf(result: PatchResult): StudioProject | null {
  if (result && typeof result === 'object' && 'artifacts' in result) {
    return result as StudioProject
  }
  return null
}

import { UPLOAD_CHUNK_BYTES, type ProjectFiles, type UploadSession } from '@shared/storage'

export class ApiError extends Error {
  code: string
  status: number
  constructor(message: string, code: string, status: number) {
    super(message)
    this.code = code
    this.status = status
  }
}

export interface ConnectionCheckResult {
  ok: boolean
  message: string
  status: 'ok' | 'invalid' | 'timeout' | 'error'
}

let onUnauthorized: (() => void) | null = null

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, init)
  } catch {
    throw new ApiError(i18next.t('api.offline'), 'offline', 0)
  }
  if (!res.ok) {
    let message = i18next.t('api.failed')
    let code = String(res.status)
    try {
      const body = (await res.json()) as { error?: { code?: string; message?: string } }
      if (body?.error?.message) message = body.error.message
      if (body?.error?.code) code = body.error.code
    } catch {
      /* keep the fallback sentence */
    }
    if (res.status === 401 && !path.startsWith('/api/auth/')) onUnauthorized?.()
    throw new ApiError(message, code, res.status)
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  if (!text) return undefined as T
  return JSON.parse(text) as T
}

const json = (body: unknown, short = false): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(short ? { 'x-studio-view': 'short' } : {}) },
  body: JSON.stringify(body),
})

const patch = (body: unknown): RequestInit => ({
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

async function fetchOne<K extends ArtifactKind>(
  projectId: string,
  kind: K,
): Promise<ArtifactOf<K> | undefined> {
  try {
    const one = await request<ArtifactOf<K> | null>(`/api/projects/${projectId}/artifacts/${kind}`)
    return one ?? undefined
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 501)) return undefined
    throw e
  }
}

export async function fetchArtifacts(projectId: string, kinds: ArtifactKind[], onProject?: (project: StudioProject) => void): Promise<Artifacts> {
  const project = await request<StudioProject>(`/api/projects/${projectId}`)
  onProject?.(project)
  if (project.artifacts) return project.artifacts

  const pairs = await Promise.all(
    kinds.map(async (kind) => {
      try {
        return [kind, await fetchOne(projectId, kind)] as const
      } catch {
        return [kind, undefined] as const
      }
    }),
  )
  const out: Artifacts = {}
  for (const [kind, value] of pairs) {
    if (value) Object.assign(out, { [kind]: value })
  }
  return out
}

export const api = {
  projectFiles: (id: string) => request<ProjectFiles>(`/api/projects/${id}/files`),
  deleteWorks: (ids: string[]) =>
    request<{ deleted: string[] }>('/api/projects', { ...json({ ids }), method: 'DELETE' }),
  deleteProjectFiles: (id: string, ids: string[]) => request<ProjectFiles>(`/api/projects/${id}/files`, { ...json({ ids }), method: 'DELETE' }),
  testEnvConnection: () =>
    request<ConnectionCheckResult>('/api/settings/connections/or-env/test', { method: 'POST' }),
  voices: () => request<Voice[]>('/api/voices'),
  sampleVoice: (id: string, voiceId: string, speed: number) =>
    request<{ file: string }>(`/api/projects/${id}/voices/sample`, json({ voiceId, speed })),

  listProjects: () => request<ProjectSummary[]>('/api/projects'),
  getProject: (id: string) => request<StudioProject>(`/api/projects/${id}`),
  createProject: async (body: {
    theme?: string
    targetSec: number
    audience?: string
    angle?: string
    tone?: string
    title?: string
    start?: boolean
    requestId?: string
    kind?: WorkKind
    format?: Format
  }) => {
    const made = await request<StudioProject | { project: StudioProject; chat?: Chat }>(
      '/api/projects',
      json(body),
    )
    if ('project' in made) return { ...made.project, chatId: made.chat?.id }
    return made
  },

  status: (id: string) => request<ProjectStatus>(`/api/projects/${id}/status`),

  patchBrief: (id: string, body: Record<string, unknown>) =>
    request<PatchResult>(`/api/projects/${id}/brief`, patch(body)),
  setFormat: (id: string, format: Format) => request<PatchResult>(`/api/projects/${id}/format`, json({ format })),
  addReference: (id: string, body: ReferenceInput) => request<PatchResult>(`/api/projects/${id}/refs`, json(body)),
  decideReferences: (id: string, body: PlanDecision) =>
    request<unknown>(`/api/projects/${id}/refs/plan`, json(body)),
  savePolicies: (id: string, refId: string, policies: ReferencePolicyInput[]) =>
    request<PatchResult>(`/api/projects/${id}/refs/${encodeURIComponent(refId)}/policies`, { ...json({ policies }), method: 'PUT' }),
  correctReference: (id: string, refId: string, body: LayoutEdit) =>
    request<PatchResult>(`/api/projects/${id}/refs/${encodeURIComponent(refId)}/correction`, { ...json(body), method: 'PUT' }),
  analyzeReference: (id: string, refId: string, action: 'read' | 'retry' | 'continue') =>
    request<unknown>(`/api/projects/${id}/refs/${encodeURIComponent(refId)}/analyze`, json({ action })),
  removeReference: (id: string, refId: string) =>
    request<PatchResult>(`/api/projects/${id}/refs/${encodeURIComponent(refId)}`, { method: 'DELETE' }),
  setReferenceTags: (id: string, refId: string, tags: string[]) =>
    request<PatchResult>(`/api/projects/${id}/refs/${encodeURIComponent(refId)}/tags`, { ...json({ tags }), method: 'PUT' }),
  addTrack: (id: string, body: TrackInput) => request<PatchResult>(`/api/projects/${id}/tracks`, json(body)),
  moveTrack: (id: string, trackId: string, index: number) =>
    request<PatchResult>(`/api/projects/${id}/tracks/${encodeURIComponent(trackId)}/position`, { ...json({ index }), method: 'PUT' }),
  removeTrack: (id: string, trackId: string) =>
    request<PatchResult>(`/api/projects/${id}/tracks/${encodeURIComponent(trackId)}`, { method: 'DELETE' }),
  setTrack: (id: string, trackId: string, body: { name: string }) =>
    request<PatchResult>(`/api/projects/${id}/tracks/${encodeURIComponent(trackId)}`, patch(body)),
  objectOptions: (id: string) =>
    request<{ ways: { way: ObjectWay; kinds: ObjectKind[]; available: boolean }[]; defaults: { object2d: ObjectWay; object3d: ObjectWay } }>(`/api/projects/${id}/objects/options`),
  objectGeneration: (id: string, generationId: string) =>
    request<{ generation: ObjectGeneration }>(`/api/projects/${id}/objects/generations/${encodeURIComponent(generationId)}`),
  generateObjects: (id: string, body: { kind: ObjectKind; prompt: string; way?: ObjectWay }) =>
    request<{ generation: ObjectGeneration }>(`/api/projects/${id}/objects/generate`, json(body)),
  setClip: (id: string, trackId: string, clipId: string, body: ClipChange & { scene?: string | null }) =>
    request<PatchResult>(`/api/projects/${id}/tracks/${encodeURIComponent(trackId)}/clips/${encodeURIComponent(clipId)}`, patch(body)),
  addClip: (id: string, trackId: string, body: ClipInput) =>
    request<PatchResult>(`/api/projects/${id}/tracks/${encodeURIComponent(trackId)}/clips`, json(body)),
  removeClip: (id: string, trackId: string, clipId: string, scene?: string) =>
    request<PatchResult>(`/api/projects/${id}/tracks/${encodeURIComponent(trackId)}/clips/${encodeURIComponent(clipId)}`, { ...json({ scene: scene ?? null }), method: 'DELETE' }),
  editClip: (id: string, trackId: string, clipId: string, scene: string | undefined, edit: ClipEdit) =>
    request<PatchResult>(`/api/projects/${id}/tracks/${encodeURIComponent(trackId)}/clips/${encodeURIComponent(clipId)}/edit`, json({ scene: scene ?? null, edit })),
  moveClip: (id: string, trackId: string, clipId: string, body: { fromSec: number }) =>
    request<PatchResult>(`/api/projects/${id}/tracks/${encodeURIComponent(trackId)}/clips/${encodeURIComponent(clipId)}/position`, { ...json(body), method: 'PUT' }),
  patchBeat: (id: string, beatId: string, body: { narration?: string; caption?: CaptionLine[]; keys?: { w?: ClipKey[] }; voiceId?: string; voiceGainDb?: number; direction?: string; holdSec?: number | null }) =>
    request<PatchResult>(`/api/projects/${id}/beats/${beatId}`, patch(body.holdSec === null ? { ...body, holdSec: 0 } : body)),
  insertBeat: (id: string, body: { narration: string; afterBeatId?: string; atStart?: boolean; query?: string; holdSec?: number }) =>
    request<PatchResult>(`/api/projects/${id}/beats`, json(body)),
  removeBeat: (id: string, beatId: string) =>
    request<PatchResult>(`/api/projects/${id}/beats/${encodeURIComponent(beatId)}`, { method: 'DELETE' }),
  reorderBeats: (id: string, beatIds: string[]) =>
    request<PatchResult>(`/api/projects/${id}/beats/order`, { ...json({ beatIds }), method: 'PUT' }),
  rewriteSentence: (id: string, sentenceId: string, text: string, version: number, short: boolean) =>
    request<PatchResult>(`/api/projects/${id}/script/rewrite`, json({ sentenceId, text, version }, short)),
  patchSentence: (id: string, sentenceId: string, text: string) =>
    request<PatchResult>(`/api/projects/${id}/script`, patch({ sentenceId, text })),
  patchResearch: (id: string, body: { facts: Fact[]; sources: Source[]; plan?: string }) =>
    request<PatchResult>(`/api/projects/${id}/research`, patch(body)),
  listAttachments: (id: string) => request<Attachment[]>(`/api/projects/${id}/attachments`),
  deleteAttachments: (id: string, ids: string[]) =>
    request<unknown>(`/api/projects/${id}/attachments`, { ...json({ ids }), method: 'DELETE' }),

  run: (id: string, stage: RunStage, parts?: RenderParts) =>
    request<{ runId?: string }>(`/api/projects/${id}/run/${stage}`, parts ? json(parts) : { method: 'POST' }),
  plan: (id: string) =>
    request<{ ok: boolean; chatId: string }>(`/api/projects/${id}/plan`, { method: 'POST' }),
  documents: (id: string) => request<DocumentsView>(`/api/projects/${id}/documents`),
  addDocument: (id: string, attachmentId: string) =>
    request<DocumentsView>(`/api/projects/${id}/documents`, json({ attachmentId })),
  removeDocument: (id: string, docId: string) =>
    request<DocumentsView>(`/api/projects/${id}/documents/${encodeURIComponent(docId)}`, { ...json({}), method: 'DELETE' }),
  startReading: (id: string, question?: string) =>
    request<DocumentsView>(`/api/projects/${id}/reading`, json(question ? { question } : {})),
  cancelReading: (id: string) => request<DocumentsView>(`/api/projects/${id}/reading/cancel`, json({})),
  studioMake: (id: string) =>
    request<{ ok: boolean; chatId: string }>(`/api/projects/${id}/studio/make`, { method: 'POST' }),
  planMode: (id: string, mode: PlanMode, chatId?: string) =>
    request<{ mode: PlanMode; chatId: string | null; started: boolean; stopped: boolean }>(
      `/api/projects/${id}/plan/mode`,
      json({ mode, ...(chatId ? { chatId } : {}) }),
    ),
  runBeats: (
    id: string,
    body: { beatIds?: string[]; all?: boolean; what: BeatWork; way?: BeatWay },
  ) => request<{ runId?: string }>(`/api/projects/${id}/run/beats`, json(body)),
  firstSong: (id: string, clipId: string, trackId: string | undefined, gainDb: number | undefined) =>
    request<PatchResult>(`/api/projects/${id}/music/first`, patch({ clipId, trackId, gainDb })),

  putCues: (id: string, cues: Record<string, MusicCue | null>) =>
    request<PatchResult>(`/api/projects/${id}/music/cues`, { ...json({ cues }), method: 'PUT' }),
  musicOptions: (id: string) => request<MusicMakeOptions>(`/api/projects/${id}/music/options`),
  generateMusic: (id: string, body: { prompt: string; title?: string }) =>
    request<MusicTrack>(`/api/projects/${id}/music/generate`, json(body)),
  deleteMusic: (id: string, trackId: string) => request<PatchResult>(`/api/projects/${id}/music/${trackId}`, { method: 'DELETE' }),
  importMusic: (id: string, from: { candidateId: string } | { attachmentId: string }, startSec: number) =>
    request<{ track: MusicTrack; view: StudioProject }>(`/api/projects/${id}/music/import`, json({ ...from, startSec })),
  searchMedia: (id: string, kind: MediaCandidate['kind'], query: string) =>
    request<MediaCandidate[]>(`/api/projects/${id}/media/search`, json({ kind, query })),
  makeImage: (id: string, prompt: string, refIds?: readonly string[]) =>
    request<AttachmentRef>(`/api/projects/${id}/media/image/generate`, json(refIds?.length ? { prompt, refIds } : { prompt })),
  imageOptions: (id: string) => request<ImageMakeOptions>(`/api/projects/${id}/media/image/options`),
  useCandidate: (id: string, beatId: string, candidateId: string) =>
    request<PatchResult>(`/api/projects/${id}/beats/${beatId}/media`, json({ candidateId })),
  useAttachment: (id: string, beatId: string, attachmentId: string) =>
    request<PatchResult>(`/api/projects/${id}/beats/${beatId}/attachment`, json({ attachmentId })),
  cancelRun: (id: string) =>
    request<void>(`/api/projects/${id}/run/cancel`, { method: 'POST' }),
  history: (id: string) => request<HistoryView>(`/api/projects/${id}/history`),
  historyAt: (id: string, seq: number) => request<HistoryAt>(`/api/projects/${id}/history/at?seq=${seq}`),
  undoChange: (id: string, seq?: number, short = false) =>
    request<ChangeResult>(`/api/projects/${id}/history/undo`, json(seq !== undefined ? { seq } : {}, short)),
  redoChange: (id: string, short = false) => request<ChangeResult>(`/api/projects/${id}/history/redo`, json({}, short)),
  restoreAt: (id: string, seq: number, short = false) => request<ChangeResult>(`/api/projects/${id}/history/restore`, json({ seq }, short)),

  videoOptions: (id: string) => request<VideoOptions>(`/api/projects/${id}/media/video/options`),
  generateVideo: (id: string, body: VideoGenerateRequest) =>
    request<VideoJob>(`/api/projects/${id}/media/video/generate`, json(body)),
  videoJob: (id: string, jobId: string) =>
    request<VideoJob>(`/api/projects/${id}/media/video/jobs/${jobId}`),
  useClip: (id: string, beatId: string, clipId: string) =>
    request<StudioProject>(`/api/projects/${id}/beats/${beatId}/clip`, json({ clipId })),

  chats: (id: string) => request<Chat[]>(`/api/projects/${id}/chats`),
  createChat: (id: string, title?: string) =>
    request<Chat>(`/api/projects/${id}/chats`, json(title ? { title } : {})),

  chatEvents: (chatId: string) => request<ChatEvent[]>(`/api/chats/${chatId}/events`),
  send: (
    chatId: string,
    text: string,
    attachments?: string[],
    marks?: Mark[],
    pick?: { show: string; n: number },
    auto?: boolean,
    shortView?: boolean,
  ) =>
    request<void>(
      `/api/chats/${chatId}/send`,
      json({
        text,
        ...(attachments?.length ? { attachments } : {}),
        ...(marks?.length ? { marks } : {}),
        ...(pick ? { pick: { show: pick.show, n: pick.n } } : {}),
        ...(auto ? { auto: true } : {}),
        ...(shortView ? { shortView } : {}),
      }),
    ),
  cancel: (chatId: string) => request<void>(`/api/chats/${chatId}/cancel`, { method: 'POST' }),
}

export async function uploadAttachment(projectId: string, file: File, onUpdate?: (view: UploadSession) => void): Promise<string> {
  const created = await request<UploadSession>('/api/uploads', json({ projectId, name: file.name, size: file.size, purpose: 'attachment', type: file.type }))
  onUpdate?.(created)
  const session = await sendUpload(created, file, onUpdate)
  if (session.state === 'failed') throw new ApiError(session.error ?? i18next.t('api.failed'), 'unreadable_upload', 400)
  return session.id
}

async function sendUpload(start: UploadSession, file: File, onUpdate?: (view: UploadSession) => void): Promise<UploadSession> {
  let session = start
  const url = `/api/uploads/${session.id}`
  let retry = 0
  while (session.state === 'receiving') {
    try {
      session = await request<UploadSession>(url + '?offset=' + session.offset, {
        method: 'PUT',
        body: file.slice(session.offset, session.offset + UPLOAD_CHUNK_BYTES),
      })
      retry = 0
      onUpdate?.(session)
    } catch (error) {
      if (!(error instanceof ApiError) || !['offline', 'upload_busy'].includes(error.code) || retry++ >= 3) throw error
      await new Promise(resolve => setTimeout(resolve, 500 * retry))
    }
  }
  while (session.state === 'waiting' || session.state === 'converting') {
    onUpdate?.(session)
    await new Promise(resolve => setTimeout(resolve, 750))
    session = await request<UploadSession>(url)
  }
  return session
}

export function fileUrl(projectId: string, relPath: string): string {
  return `${window.location.origin}/files/${projectId}/${relPath.replace(/^\/+/, '')}`
}

export function fileBase(projectId: string): string {
  return `${window.location.origin}/files/${projectId}`
}

const THUMB_SCALE = 2

export function thumbWidth(cssWidth: number): number {
  return Math.round(cssWidth * THUMB_SCALE)
}

export function pageUrl(projectId: string, docId: string, page: number, cssWidth: number, citationId?: string): string {
  const width = Math.min(2400, Math.max(1, thumbWidth(cssWidth)))
  const cite = citationId ? `&citationId=${encodeURIComponent(citationId)}` : ''
  return `/api/projects/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(docId)}/pages/${encodeURIComponent(String(page))}?width=${width}${cite}`
}

export function thumbUrl(projectId: string, relPath: string, cssWidth: number): string {
  return `${fileUrl(projectId, relPath)}?w=${thumbWidth(cssWidth)}`
}

export function previewUrl(projectId: string, path: string, cssWidth?: number): string {
  if (/^https?:\/\//.test(path)) return path
  const small = cssWidth ? `${path.includes('?') ? '&' : '?'}w=${thumbWidth(cssWidth)}` : ''
  if (path.startsWith('/files/')) return `${window.location.origin}${path}${small}`
  return cssWidth ? thumbUrl(projectId, path, cssWidth) : fileUrl(projectId, path)
}

export const FONT_URL = () => `${window.location.origin}/static/fonts/${CAPTION_FONT_FILE}`

export async function followVideoJob(
  projectId: string,
  job: VideoJob,
  opts: {
    onUpdate?: (job: VideoJob) => void
    signal?: AbortSignal
    intervalMs?: number
    fetchJob?: (projectId: string, jobId: string) => Promise<VideoJob>
    sleep?: (ms: number) => Promise<void>
  } = {},
): Promise<VideoJob> {
  const fetchJob = opts.fetchJob ?? api.videoJob
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  let current = job
  let misses = 0
  while (current.status === 'queued' || current.status === 'running') {
    if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError')
    await sleep(opts.intervalMs ?? 3000)
    if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError')
    try {
      current = await fetchJob(projectId, job.id)
      misses = 0
      opts.onUpdate?.(current)
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'offline' || ++misses >= 5) throw e
    }
  }
  return current
}
