import { useSyncExternalStore } from 'react'


export interface PreviewState {
  playing: boolean
  time: number
  duration: number
}

const IDLE: PreviewState = { playing: false, time: 0, duration: 0 }

let audio: HTMLAudioElement | null = null
let activeKey: string | null = null
let state: PreviewState = IDLE
let stopAt: number | null = null
let frame = 0
const listeners = new Set<() => void>()

function emit(next: PreviewState) {
  state = next
  for (const l of listeners) l()
}

function tick() {
  if (!audio || activeKey === null) return
  if (stopAt !== null && audio.currentTime >= stopAt) {
    stop()
    return
  }
  emit({ playing: !audio.paused, time: audio.currentTime, duration: Number.isFinite(audio.duration) ? audio.duration : 0 })
  frame = requestAnimationFrame(tick)
}

export function stop(): void {
  cancelAnimationFrame(frame)
  audio?.pause()
  activeKey = null
  stopAt = null
  emit(IDLE)
}

export function toggle(key: string, url: string, range: { from?: number; to?: number } = {}): void {
  if (activeKey === key) {
    stop()
    return
  }
  stop()
  audio ??= new Audio()
  audio.src = url
  audio.currentTime = range.from ?? 0
  activeKey = key
  stopAt = range.to ?? null
  audio.onended = stop
  audio.onerror = stop
  void audio.play().then(
    () => {
      if (activeKey === key) frame = requestAnimationFrame(tick)
    },
    () => {
      if (activeKey === key) stop()
    },
  )
  emit({ playing: true, time: range.from ?? 0, duration: 0 })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function onPreviewStart(listener: () => void): () => void {
  return subscribe(() => {
    if (state.playing) listener()
  })
}

export function usePreview(key: string): PreviewState {
  return useSyncExternalStore(subscribe, () => (activeKey === key ? state : IDLE))
}
