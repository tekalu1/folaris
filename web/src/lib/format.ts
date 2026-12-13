import { lastClipEndSec } from '@shared/clips'
import { holdOf, sceneSec } from '@shared/length'
import type { AudioBody, BeatSpec, Track } from '../types'

/** 「0:58」「1:12」 */
export function clockLabel(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** 「33 MB」 */
export function sizeLabel(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}


const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY

export function whenLabel(iso: string, language: string, now: string): string {
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return ''
  const ago = Date.now() - then
  if (ago < MINUTE) return now
  const always = new Intl.RelativeTimeFormat(language, { numeric: 'always' })
  if (ago < HOUR) return always.format(-Math.floor(ago / MINUTE), 'minute')
  if (ago < DAY) return always.format(-Math.floor(ago / HOUR), 'hour')
  if (ago < 2 * DAY) return new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(-1, 'day')
  if (ago < WEEK) return always.format(-Math.floor(ago / DAY), 'day')
  if (ago < 4 * WEEK) return always.format(-Math.floor(ago / WEEK), 'week')
  const sameYear = new Date(then).getFullYear() === new Date().getFullYear()
  return new Intl.DateTimeFormat(language, { year: sameYear ? undefined : 'numeric', month: 'long', day: 'numeric' }).format(then)
}

export function elapsedSeconds(iso: string, now = Date.now()): number {
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return 0
  return Math.max(0, Math.floor((now - then) / 1000))
}

export function beatSeconds(beat: BeatSpec, audio?: AudioBody, speed?: number): number {
  return sceneSec({ ...beat, holdSec: holdOf(beat.holdSec) }, audio?.items?.[beat.id]?.durationSec, speed)
}

export function videoSeconds(beats: BeatSpec[], tracks?: readonly Track[], audio?: AudioBody, speed?: number): number {
  const scenes = beats.reduce((a, b) => a + beatSeconds(b, audio, speed), 0)
  return Math.max(scenes, lastClipEndSec(tracks))
}
