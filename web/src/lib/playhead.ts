import { useSyncExternalStore } from 'react'

export class Playhead {
  frame = 0
  playing = false
  private listeners = new Set<() => void>()

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  set(frame: number, playing = this.playing): void {
    if (frame === this.frame && playing === this.playing) return
    this.frame = frame
    this.playing = playing
    for (const l of this.listeners) l()
  }
}

export function usePlayhead<T extends string | number | boolean>(playhead: Playhead, select: (p: Playhead) => T): T {
  return useSyncExternalStore(playhead.subscribe, () => select(playhead))
}
