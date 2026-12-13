import { backgroundSegments, beatFrames } from './backgrounds'
import { clipHasPiece, valuesAt } from './clips'
import { valueAt } from './keyframes'
import { cueGain, duckFactor, MUSIC } from './music'
import { FPS, sceneVoiceVolume } from './style'
import { timelineOf } from './tracks'
import type { Beat, TimelineClip, TimelineTrack, VideoProps } from './types'

type Input = Pick<VideoProps, 'beats' | 'tracks' | 'timeline' | 'music' | 'totalFrames'>
type Span = { track: TimelineTrack; clip: TimelineClip; beat?: Beat; from: number; frames: number }

function visualClips(track: TimelineTrack, beats: Beat[], fps: number) {
  const clips = track.clips
  if (track.kind !== 'video' || clips.length !== beats.length || !clips.every((c, i) =>
    c.role === 'visual' && c.scene === beats[i]!.id && c.beatId === c.scene && !c.fromSec &&
    c.lenSec === undefined && !c.file && !c.fx?.length && !c.rot && c.x === 0.5 && c.y === 0.5 &&
    c.opacity === 1 && c.w === 1 && JSON.stringify(c.keys) === JSON.stringify(beats[i]!.keys))) return clips
  const byId = new Map(clips.map(c => [c.scene, c]))
  return backgroundSegments(beats, fps).map(({ beat, frames }) => ({
    ...byId.get(beat.id)!, keys: beat.keys, lenSec: frames / fps, transition: beat.transitionOut,
  }))
}

export function playback(input: Input, fps: number = FPS) {
  const { beats, music } = input
  const timeline = input.timeline ?? timelineOf(input, beats)
  const sources = new Map(beats.map(b => [b.id, b]))
  const songs = new Map(beats.flatMap(b => b.bgm ? [[b.bgm.track.id, b.bgm.track] as const] : []))
  const ends = new Map<string, { from: number; to: number }>()
  const ordered: Beat[] = []
  let end = 0
  for (const scene of timeline.scenes) {
    const beat = sources.get(scene.id)
    const from = end
    end += scene.holdSec !== undefined ? Math.max(1, Math.round(scene.holdSec * fps)) : beat ? beatFrames(beat, fps) : 1
    ends.set(scene.id, { from, to: end })
    if (beat) ordered.push({ ...beat, durationSec: (end - from) / fps })
  }

  let frames = Math.max(1, end, input.totalFrames ?? 0)
  const spans: Span[] = []
  for (const track of [...timeline.tracks].reverse()) {
    for (const raw of visualClips(track, ordered, fps)) {
      const scene = raw.scene ? ends.get(raw.scene) : undefined
      if (raw.scene && !scene) continue
      const source = raw.beatId ? sources.get(raw.beatId) : undefined
      const beat = source && 'transition' in raw ? { ...source, transitionOut: raw.transition } : source
      const song = raw.musicId ? music?.[raw.musicId] ?? songs.get(raw.musicId) : undefined
      const file = raw.file ?? song?.file ?? (track.kind === 'voice' ? beat?.audio?.file :
        (track.kind === 'video' || track.kind === 'image') && beat?.asset?.status === 'ready' ? beat.asset.file : undefined)
      const clip = { ...raw, file }
      if (!((clip.role ?? clip.appearance) === 'visual' && beat) && !clipHasPiece(track.kind, clip)) continue
      const start = (scene?.from ?? 0) + clip.fromSec * fps
      const from = Math.round(start)
      const voice = track.kind === 'voice' && beat?.audio
      const to = clip.lenSec !== undefined ? Math.round(start + clip.lenSec * fps)
        : voice ? from + Math.ceil(voice.durationSec * fps) : scene?.to
      if (to !== undefined && to <= from) continue
      if (to !== undefined) frames = Math.max(frames, to)
      spans.push({ track, clip, beat, from, frames: to === undefined ? 0 : to - from })
    }
  }
  for (const span of spans) if (!span.frames) span.frames = frames - span.from
  const active = spans.filter(s => s.frames > 0)
  const voices = active.filter(s => s.track.kind === 'voice').sort((a, b) => a.from - b.from)
  return { frames, spans: active, voices, ends }
}

/** A scene's narration (the clips the work's voice gain and the export's voice levelling apply to). */
export function isVoice({ clip }: Pick<Span, 'clip'>): boolean {
  return (clip.role ?? clip.appearance) === 'voice'
}

const unit = (v: number) => Math.max(0, Math.min(1, v))

export function sample({ clip, frames }: Span, frame: number, fps: number) {
  const local = frame / fps
  const t = local + (clip.offsetSec ?? 0)
  const duration = clip.effectLenSec ?? frames / fps
  const q = t / duration
  const v = valuesAt(clip, local)
  const at = (key: keyof NonNullable<TimelineClip['keys']>, base: number) => valueAt(clip.keys?.[key], base, local)
  let glow = 0
  let fade = 1
  for (const fx of clip.fx ?? []) {
    switch (fx.kind) {
      case 'glow': glow = at('glow.amount', fx.amount); break
      case 'push': v.w *= 1 + at('push.amount', fx.amount) * q / 200; break
      case 'flow': v.x += (fx.dir === 'l' ? -1 : 1) * at('flow.amount', fx.amount) * 0.003 * (q - 0.5); break
      case 'zoom': v.w *= 1 + (at('zoom.amount', fx.amount) / 100 - 1) * (1 - unit(t / 0.6)); break
      case 'rise': {
        const sec = at('rise.sec', fx.sec)
        const p = sec > 0 ? unit(t / sec) : 1
        v.y += 0.06 * (1 - p) ** 2
        v.opacity *= p
        break
      }
      case 'fade': {
        const start = at('fade.inSec', fx.inSec)
        const end = at('fade.outSec', fx.outSec)
        if (start > 0) fade *= unit(t / start)
        if (end > 0) fade *= unit((duration - t) / end)
        break
      }
    }
  }
  return { ...v, opacity: v.opacity * fade, fade, glow, rot: at('rot', clip.rot ?? 0),
    pan: Math.max(-1, Math.min(1, at('pan', clip.pan ?? 0) / 100)) }
}

/** How a voice or sound clip plays. `levelDb` evens a voice out (`VideoProps.voiceLevelDb`); the work's and the scene's gains go on top. */
export function audioOptions(span: Span, voices: Span[], fps: number, workDb?: number, levelDb = 0) {
  const { track, clip, from, frames } = span
  const song = track.kind === 'sound' && track.soundKind === 'bgm'
  const windows: { from: number; to: number }[] = []
  if (song && clip.duck !== false) {
    for (const v of voices) {
      const start = Math.max(0, v.from - from)
      const length = v.beat?.audio ? Math.min(v.frames, Math.max(1, Math.round(v.beat.audio.durationSec * fps))) : v.frames
      const to = Math.min(frames, v.from + length - from)
      if (to <= start) continue
      const last = windows.at(-1)
      if (last && start - last.to <= Math.round(MUSIC.duckHoldSec * fps)) last.to = Math.max(last.to, to)
      else windows.push({ from: start, to })
    }
  }
  return {
    loop: song,
    trim: [clip.offsetSec ?? 0] as const,
    pan: clip.pan || clip.keys?.pan ? (f: number) => sample(span, f, fps).pan : undefined,
    volume: (f: number) => {
      const { gainDb, fade } = sample(span, f, fps)
      const gain = song ? cueGain(gainDb) * duckFactor(windows, f, fps)
        : sceneVoiceVolume(isVoice(span) ? (workDb ?? 0) + levelDb : 0, gainDb)
      return gain * fade
    },
  }
}
