import type { PreviewHandle } from 'xinema/react'
import type { ClipObject, VideoProps } from '@shared/types'
import type { ObjectBox } from '@video/objects'
import type { ObjectPlace } from '../lib/object-drag'

type PreviewPlayerEvent = 'frameupdate' | 'play' | 'pause' | 'ended'
type PreviewPlayerListener = (event: { detail: { frame: number } }) => void

export interface ObjectTools {
  draft(trackId: string, clipId: string, place: ObjectPlace | null, object?: ClipObject): void
  box(object: ClipObject): ObjectBox
}

export interface PreviewPlayer {
  seekTo(frame: number): void
  getCurrentFrame(): number
  isPlaying(): boolean
  play(): void
  pause(): void
  addEventListener(type: PreviewPlayerEvent, listener: PreviewPlayerListener): void
  removeEventListener(type: PreviewPlayerEvent, listener: PreviewPlayerListener): void
  objects?: ObjectTools
}

const eventName = {
  frameupdate: 'frame',
  play: 'play',
  pause: 'pause',
  ended: 'ended',
} as const

export function xinemaPreviewPlayer(handle: PreviewHandle<VideoProps>, audioCtx: AudioContext, objects: ObjectTools): PreviewPlayer {
  const subscriptions = new Map<PreviewPlayerListener, Partial<Record<PreviewPlayerEvent, () => void>>>()
  return {
    objects,
    seekTo: (frame) => handle.seek(frame),
    getCurrentFrame: () => handle.frame,
    isPlaying: () => handle.playing,
    play: () => {
      if (audioCtx.state === 'suspended') void audioCtx.resume()
      handle.play()
    },
    pause: () => handle.pause(),
    addEventListener(type, listener) {
      const wrapped = (frame: number) => listener({ detail: { frame } })
      const off = handle.on(eventName[type], wrapped)
      const byType = subscriptions.get(listener) ?? {}
      byType[type] = off
      subscriptions.set(listener, byType)
    },
    removeEventListener(type, listener) {
      subscriptions.get(listener)?.[type]?.()
      const byType = subscriptions.get(listener)
      if (byType) delete byType[type]
    },
  }
}
