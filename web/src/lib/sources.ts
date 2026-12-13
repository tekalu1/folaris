import { extensionOf } from '@shared/attachments'
import { cleanRefIds } from '@shared/references'
import { MUSIC_MODELS } from '@shared/settings'
import { DEFAULT_FORMAT, isFormat } from '@shared/style'
import type { AttachmentRef, Format, MediaCandidate, MusicTrack, Reference, VideoClip, VideoOptions } from '@shared/types'
import { api, fileUrl, followVideoJob, thumbUrl, uploadAttachment } from './api'


export type SourceKind = 'image' | 'video' | 'audio' | 'object2d' | 'object3d'

export type SourceFrom = 'find' | 'make' | 'up'

type SourceRef =
  | { type: 'candidate'; candidate: MediaCandidate }
  | { type: 'attachment'; attachment: AttachmentRef }
  | { type: 'clip'; clip: VideoClip }
  | { type: 'track'; track: MusicTrack }

export interface SourceItem {
  key: string
  from: SourceFrom
  kind: SourceKind
  name: string
  picture?: string
  video?: string
  durationSec?: number
  listen?: string
  made?: boolean
  addedAt?: string
  ref: SourceRef
}

export interface MakeInfo {
  seconds?: number
  shape?: Format
  model?: string
  blocked?: boolean
}

export interface RefChoice {
  id: string
  title: string
  kind: Reference['kind']
  picture?: string
}

const REF_PX = 64

export function refChoices(projectId: string, refs: readonly Reference[] | undefined): RefChoice[] {
  return (refs ?? []).map((r) => ({
    id: r.id,
    title: r.title,
    kind: r.kind,
    picture: r.preview ?? (r.kind === 'image' && r.file ? thumbUrl(projectId, r.file, REF_PX) : undefined),
  }))
}

export function attachableIds(ids: readonly string[] | undefined, choices: readonly RefChoice[]): string[] {
  return (cleanRefIds(ids) ?? []).filter((id) => choices.some((c) => c.id === id))
}

export interface Sources {
  search: (kind: SourceKind, query: string, signal: AbortSignal) => Promise<SourceItem[]>
  make: (kind: SourceKind, prompt: string, signal: AbortSignal, refIds?: readonly string[]) => Promise<SourceItem>
  upload: (kind: SourceKind, file: File, onShare: (share: number) => void) => Promise<SourceItem>
  makeInfo: (kind: SourceKind) => Promise<MakeInfo>
}

export const UPLOAD_RULES: Record<SourceKind, { ext: readonly string[]; accept: string; maxMb: number }> = {
  image: { ext: ['png', 'jpg', 'jpeg'], accept: '.png,.jpg,.jpeg,image/png,image/jpeg', maxMb: 20 },
  video: { ext: ['mp4', 'mov'], accept: '.mp4,.mov,video/mp4,video/quicktime', maxMb: 200 },
  audio: { ext: ['mp3', 'wav'], accept: '.mp3,.wav,audio/mpeg,audio/wav', maxMb: 50 },
  object2d: { ext: ['svg', 'png'], accept: '.svg,.png,image/svg+xml,image/png', maxMb: 20 },
  object3d: { ext: ['glb', 'gltf'], accept: '.glb,.gltf,model/gltf-binary,model/gltf+json', maxMb: 20 },
}

export class SourceRefusal extends Error {
  constructor(readonly reason: 'type' | 'size') {
    super(reason)
  }
}

export function checkUpload(kind: SourceKind, file: Pick<File, 'name' | 'size'>): void {
  const rule = UPLOAD_RULES[kind]
  if (!rule.ext.includes(extensionOf(file.name))) throw new SourceRefusal('type')
  if (file.size > rule.maxMb * 1024 * 1024) throw new SourceRefusal('size')
}

const TILE_PX = 128

function bareName(name: string): string {
  return name.replace(/\.[^.]+$/, '') || name
}

function foundItem(kind: SourceKind, c: MediaCandidate): SourceItem {
  const base = { key: `find:${c.id}`, from: 'find' as const, kind, name: c.title, durationSec: c.durationSec, ref: { type: 'candidate' as const, candidate: c } }
  if (kind === 'audio') return { ...base, listen: c.previewUrl }
  return { ...base, picture: c.previewUrl ?? (kind === 'image' ? c.url : undefined) }
}

function attachmentItem(projectId: string, kind: SourceKind, a: AttachmentRef, from: 'make' | 'up', durationSec?: number): SourceItem {
  const rel = `attachments/${a.id}`
  const base = { key: `${from}:${a.id}`, from, kind, name: bareName(a.name), durationSec, made: from === 'make', ref: { type: 'attachment' as const, attachment: a } }
  if (kind === 'image' || kind === 'object2d') return { ...base, picture: thumbUrl(projectId, rel, TILE_PX) }
  if (kind === 'video') return { ...base, video: fileUrl(projectId, rel) }
  if (kind === 'audio') return { ...base, listen: fileUrl(projectId, rel) }
  return base
}

function clipItem(projectId: string, clip: VideoClip): SourceItem {
  return { key: `make:${clip.id}`, from: 'make', kind: 'video', name: clip.prompt, video: fileUrl(projectId, clip.file), durationSec: clip.durationSec, made: true, ref: { type: 'clip', clip } }
}

export function trackItem(projectId: string, track: MusicTrack, durationSec?: number): SourceItem {
  return { key: `make:${track.id}`, from: 'make', kind: 'audio', name: track.title, listen: fileUrl(projectId, track.file), durationSec, made: true, addedAt: track.addedAt, ref: { type: 'track', track } }
}

function musicModelName(id: string | undefined): string | undefined {
  return MUSIC_MODELS.find((model) => model.id === id)?.name.replace(/（.*）$/, '')
}

export function videoSeconds(options: VideoOptions | null, durationSec = 5): number {
  const list = options?.durations?.length ? [...options.durations].sort((a, b) => a - b) : null
  return list ? (list.find((d) => d >= durationSec) ?? list[list.length - 1]) : durationSec
}

const PROBE_WAIT_MS = 5000

function probeSeconds(url: string, kind: 'video' | 'audio'): Promise<number | undefined> {
  if (typeof document === 'undefined') return Promise.resolve(undefined)
  return new Promise((resolve) => {
    const media = document.createElement(kind)
    const done = (sec?: number) => {
      media.removeAttribute('src')
      media.load()
      resolve(sec !== undefined && Number.isFinite(sec) && sec > 0 ? sec : undefined)
    }
    media.preload = 'metadata'
    media.onloadedmetadata = () => done(media.duration)
    media.onerror = () => done()
    media.src = url
    window.setTimeout(() => done(), PROBE_WAIT_MS)
  })
}

const trackLengths = new Map<string, Promise<number | undefined>>()

export function trackSeconds(projectId: string, track: MusicTrack): Promise<number | undefined> {
  const url = fileUrl(projectId, track.file)
  let sec = trackLengths.get(url)
  if (!sec) {
    sec = probeSeconds(url, 'audio')
    trackLengths.set(url, sec)
  }
  return sec
}

async function fileSeconds(file: File, kind: 'video' | 'audio'): Promise<number | undefined> {
  if (typeof URL.createObjectURL !== 'function') return undefined
  const local = URL.createObjectURL(file)
  try {
    return await probeSeconds(local, kind)
  } finally {
    URL.revokeObjectURL(local)
  }
}

export function projectSources(projectId: string, format?: Format | null): Sources {
  const shape = isFormat(format) ? format : DEFAULT_FORMAT
  let videoOptions: ReturnType<typeof api.videoOptions> | undefined
  let musicOptions: ReturnType<typeof api.musicOptions> | undefined
  const video = () => (videoOptions ??= api.videoOptions(projectId))
  const music = () => (musicOptions ??= api.musicOptions(projectId))

  return {
    async search(kind, query) {
      if (kind === 'object2d' || kind === 'object3d') throw new Error('objects are not searched here')
      const found = await api.searchMedia(projectId, kind === 'audio' ? 'music' : kind, query)
      return found.map((c) => foundItem(kind, c))
    },

    async make(kind, prompt, signal, refIds) {
      if (kind === 'object2d' || kind === 'object3d') throw new Error('objects are made by objects.generate')
      if (kind === 'image') return attachmentItem(projectId, 'image', await (refIds?.length ? api.makeImage(projectId, prompt, refIds) : api.makeImage(projectId, prompt)), 'make')
      if (kind === 'video') {
        const job = await followVideoJob(projectId, await api.generateVideo(projectId, { prompt, durationSec: videoSeconds(await video()) }), { signal })
        if (job.status !== 'done' || !job.clip) throw new Error(job.error?.message ?? job.status)
        return clipItem(projectId, job.clip)
      }
      const track = await api.generateMusic(projectId, { prompt })
      return trackItem(projectId, track, await trackSeconds(projectId, track))
    },

    async upload(kind, file, onShare) {
      checkUpload(kind, file)
      const seconds = kind === 'video' || kind === 'audio' ? await fileSeconds(file, kind) : undefined
      const id = await uploadAttachment(projectId, file, (view) => onShare(view.size > 0 ? view.offset / view.size : 0))
      const attachmentKind = kind === 'object2d' || kind === 'object3d' ? 'other' : kind
      return attachmentItem(projectId, kind, { id, name: file.name, kind: attachmentKind, bytes: file.size }, 'up', seconds)
    },

    async makeInfo(kind) {
      if (kind === 'object2d' || kind === 'object3d') return {}
      if (kind === 'image') return { shape }
      if (kind === 'video') {
        const options = await video()
        const seconds = videoSeconds(options)
        return { seconds, shape, blocked: Boolean(options.unavailable) }
      }
      const options = await music()
      return { model: musicModelName(options.model) }
    },
  }
}
