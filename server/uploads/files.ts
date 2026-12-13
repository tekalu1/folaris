import fs from 'node:fs/promises'
import path from 'node:path'
import { orderedMusicTracks } from '../../shared/music'
import type { FileGroup, ProjectFileItem, ProjectFiles } from '../../shared/storage'
import { trackNameJa, tracksOf } from '../../shared/tracks'
import { listHistory, readArtifact, readHistory } from '../artifacts/store'
import { projectFile } from '../lib/paths'
import { projectBytes } from '../lib/storage'
import { listClips } from '../video/jobs'
import { uploadJobs } from './sessions'

const imageTypes = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
const videoTypes = new Set(['.mp4', '.webm'])
const audioTypes = new Set(['.wav', '.mp3', '.m4a'])

function fileKind(name: string): ProjectFileItem['kind'] | undefined {
  const ext = path.extname(name).toLowerCase()
  if (imageTypes.has(ext)) return 'image'
  if (videoTypes.has(ext)) return 'video'
  if (audioTypes.has(ext)) return 'audio'
}

async function mediaFiles(projectId: string, dir: string): Promise<string[]> {
  const entries = await fs.readdir(projectFile(projectId, dir), { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  return (await Promise.all(entries.filter(entry => !entry.name.startsWith('.')).map(async entry => {
    const file = dir + '/' + entry.name
    if (entry.isDirectory()) return mediaFiles(projectId, file)
    return entry.isFile() && fileKind(entry.name) ? [file] : []
  }))).flat()
}

export async function projectFiles(id: string): Promise<ProjectFiles> {
  const [assets, beats, audio, render, clips, totalBytes, files] = await Promise.all([
    readArtifact(id, 'assets'), readArtifact(id, 'beats'), readArtifact(id, 'audio'), readArtifact(id, 'render'), listClips(id),
    projectBytes(id), Promise.all(['uploads', 'assets', 'audio', 'music', 'out'].map(dir => mediaFiles(id, dir))),
  ])
  const uploaded = new Map<string, string | undefined>()
  // Old uploads lived beside generated media. The previous versions keep their origin.
  for (const version of await listHistory(id, 'assets')) {
    const past = await readHistory(id, 'assets', version)
    for (const item of Object.values(past?.body.items ?? {})) {
      if (item.source === 'upload') uploaded.set(item.file, item.credit)
    }
  }
  for (const item of Object.values(assets?.body.items ?? {})) {
    if (item.source === 'upload') uploaded.set(item.file, item.credit)
  }
  const timed = new Map([
    ...Object.values(audio?.body.items ?? {}), ...clips, ...(render ? [render.body] : []),
  ].map(item => [item.file, item.durationSec]))
  const named = new Map(orderedMusicTracks(assets?.body.music).map(track => [track.file, track.title]))
  beats?.body.beats.forEach((beat, index) => {
    const image = assets?.body.items[beat.id]
    const voice = audio?.body.items[beat.id]
    if (image) named.set(image.file, `Scene ${index + 1} · ${image.mediaType === 'video' ? 'Video' : 'Image'}`)
    if (voice) named.set(voice.file, `Scene ${index + 1} narration`)
  })
  for (const track of tracksOf(assets?.body)) {
    for (const clip of track.clips ?? []) {
      if (clip.file) named.set(clip.file, `Track “${trackNameJa(track)}” · ${clip.title ?? 'Media'}`)
    }
  }
  if (render) named.set(render.body.file, 'Exported video')
  const view: ProjectFiles = {
    totalBytes, groups: { uploads: { bytes: 0, items: [] }, made: { bytes: 0, items: [] }, exported: { bytes: 0, items: [] } },
    jobs: uploadJobs(id),
  }
  for (const file of files.flat().sort()) {
    const stat = await fs.stat(projectFile(id, file)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (!stat) continue
    const inUploads = file.startsWith('uploads/')
    const group: FileGroup = file.startsWith('out/') ? 'exported' : inUploads || uploaded.has(file) ? 'uploads' : 'made'
    const metadata = inUploads
      ? await fs.readFile(projectFile(id, file + '.json'), 'utf8').then(
        data => JSON.parse(data) as { name?: string; durationSec?: number },
      ).catch(() => undefined)
      : undefined
    const title = metadata?.name ?? uploaded.get(file) ?? named.get(file) ?? path.basename(file)
    const item = { id: file, file, bytes: stat.size, kind: fileKind(file)!, name: title, durationSec: metadata?.durationSec ?? timed.get(file) }
    view.groups[group].items.push(item)
    view.groups[group].bytes += item.bytes
  }
  return view
}

