import { playback } from '../../shared/clip-playback'
import type { Beat, Format, Track, VideoProps, Timeline, MusicTrack, RenderParts } from '../../shared/types'
import { AUDIO } from '../../shared/style'
import { CAPTION_FONT_FILE } from '../../shared/caption-font'

export function localBase(port = Number(process.env.PORT ?? 8787)): string {
  return `http://127.0.0.1:${port}`
}


function fileBaseFor(token: string, base = localBase()): string {
  return `${base}/render-files/${token}`
}

function fontUrl(base = localBase()): string {
  return `${base}/static/fonts/${CAPTION_FONT_FILE}`
}

/**
 * What the renderer needs, and nothing else. In v2 the beats are composed from
 * three artifacts rather than read off one project object, so the renderer
 * takes the composed list instead of depending on a whole project shape.
 */
export interface RenderInput extends Pick<VideoProps, 'timeline' | 'music' | 'totalFrames'> {
  id: string
  beats: Beat[]
  bgm?: { file: string; gainDb: number }
  voiceGainDb?: number
  /** The timeline's tracks, front first; missing for a video that never changed them (= the 4 starting tracks). */
  tracks?: Track[]
  /** The work's shape (the brief's `format`); missing = 9:16. The export's size follows it. */
  format?: Format
}

export function videoPropsFor(project: RenderInput, token: string, base?: string): VideoProps {
  const fileBase = fileBaseFor(token, base)
  return {
    beats: project.beats,
    ...(project.timeline ? { timeline: project.timeline, music: project.music, totalFrames: project.totalFrames } : {}),
    fileBase,
    fontUrl: fontUrl(base),
    bgm: project.bgm
      ? { url: `${fileBase}/${project.bgm.file}`, gainDb: project.bgm.gainDb ?? AUDIO.bgmGainDb }
      : undefined,
    ...(project.voiceGainDb ? { voiceGainDb: project.voiceGainDb } : {}),
    ...(project.tracks ? { tracks: project.tracks } : {}),
    ...(project.format ? { format: project.format } : {}),
  }
}

export function renderContent(full: Beat[], timeline: Timeline, music: Record<string, MusicTrack>, parts: Required<RenderParts>) {
  const totalFrames = playback({ beats: full, timeline, music }).frames
  const tracks = timeline.tracks
    .filter(t => (parts.voice || t.kind !== 'voice') && (parts.bgm || t.kind !== 'sound' || t.soundKind !== 'bgm'))
    .map(t => parts.captions ? t : { ...t, clips: t.clips.filter(c => c.role !== 'caption') })
  const beats = full.map(beat => ({
    ...beat,
    ...(parts.captions ? {} : { caption: [] }),
    ...(parts.bgm ? {} : { bgm: null }),
    ...(parts.voice ? {} : { audio: undefined }),
  }))
  return { beats, timeline: { ...timeline, tracks }, music, totalFrames }
}
