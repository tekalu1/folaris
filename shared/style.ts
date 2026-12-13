/**
 * Visual + timing constants shared by the xinema composition (video/), the
 * Player preview and the web UI. Dependency-free on purpose.
 */
import type { BriefMusic, CaptionColor, Format } from './types'

export const FPS = 30

export const FORMATS: readonly Format[] = ['9:16', '16:9', '1:1', '4:5']
export const DEFAULT_FORMAT: Format = '9:16'

const FORMAT_SIZE: Record<Format, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
}

const FORMAT_LABEL: Record<Format, string> = {
  '9:16': 'Portrait',
  '16:9': 'Landscape',
  '1:1': 'Square',
  '4:5': 'Tall',
}

export function isFormat(value: unknown): value is Format {
  return typeof value === 'string' && (FORMATS as readonly string[]).includes(value)
}

export type Canvas = { width: number; height: number; fps: number; ratio: { w: number; h: number } }

export function canvasOf(format?: Format | null): Canvas {
  const key = isFormat(format) ? format : DEFAULT_FORMAT
  const [w, h] = key.split(':').map(Number)
  return { ...FORMAT_SIZE[key], fps: FPS, ratio: { w, h } }
}

export function formatName(format?: Format | null): string {
  return FORMAT_LABEL[isFormat(format) ? format : DEFAULT_FORMAT]
}

export function formatLabel(format?: Format | null): string {
  const key = isFormat(format) ? format : DEFAULT_FORMAT
  return `${FORMAT_LABEL[key]} short video (${key})`
}

export const CAPTION_COLORS: Record<CaptionColor, string> = {
  white: '#FFFFFF',
  yellow: '#FFE600',
  red: '#FF1738',
  orange: '#FF5A20',
}

export const CAPTION = {
  fontFamily: 'Noto Sans JP',
  fontWeight: 900,
  /** px at 1080 width; shrinks automatically for long lines (see video/Caption.tsx) */
  fontSizePx: 72,
  minFontSizePx: 56,
  lineHeight: 1.05,
  strokePx: 12,
  shadowPx: 3,
  /** horizontal safe margin, px at 1080 width */
  marginX: 80,
  /** vertical center of the caption block as a fraction of height */
  centerY: 0.5,
  /** entrance animation length in seconds */
  entranceSec: 0.22,
} as const

export const MOTION = {
  zoomFrom: 1.0,
  zoomTo: 1.07,
  punchZoomTo: 1.25,
  punchFrames: 6,
} as const

export const TIMING = {
  /** silence appended after each narration, seconds */
  padSec: 0.15,
  /** used to estimate a beat's length before TTS exists */
  charsPerSec: 6.5,
  minBeatSec: 1.2,
  interstitialSec: 0.4,
} as const

export const SCRIPT = {
  lengthChoices: [30, 60, 90] as const,
  defaultTargetSec: 60,
} as const

/**
 * The narrator's reading speed (`VoiceSetting.speed`). Shorts are read fast,
 * so a new video starts at 1.3; a video made before keeps what it saved.
 */
export const VOICE_SPEED = {
  choices: [1, 1.2, 1.3, 1.5] as const,
  defaultForNew: 1.3,
  /** The range the mixer accepts; a value outside is clamped, never refused. */
  min: 0.6,
  max: 1.5,
} as const

/** The speed a voice setting actually asks for: missing or nonsense → 1, else clamped. */
export function voiceSpeed(speed?: number): number {
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed <= 0) return 1
  return Math.min(VOICE_SPEED.max, Math.max(VOICE_SPEED.min, speed))
}

export const VOICE_GAIN = { min: -20, max: 6, step: 0.5 } as const

export function voiceGainDb(db?: number): number {
  if (typeof db !== 'number' || !Number.isFinite(db)) return 0
  const clamped = Math.min(VOICE_GAIN.max, Math.max(VOICE_GAIN.min, db))
  return Math.round(clamped / VOICE_GAIN.step) * VOICE_GAIN.step
}

export function sceneVoiceVolume(workDb?: number, sceneDb?: number): number {
  return Math.pow(10, ((workDb ?? 0) + (sceneDb ?? 0)) / 20)
}

/**
 * How many times faster the narration is actually spoken at this setting.
 * Used as a planning estimate; the final duration always follows the audio.
 */
function speechRate(speed?: number): number {
  return voiceSpeed(speed)
}

/**
 * How long a script takes to read aloud, in seconds — an estimate:
 * `TIMING.charsPerSec` at this speed, and `TIMING.padSec` after each sentence
 * (the same figures a beat's length is estimated from before its voice exists).
 * The finished video's length follows the real audio, which this does not know.
 */
export function isEnglish(text: string): boolean {
  return /[a-z]/i.test(text) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)
}

function readingSpeed(text: string) {
  return isEnglish(text) ? 14 : TIMING.charsPerSec
}

export function estimateSpeechSec(sentences: string[], speed = 1): number {
  const chars = sentences.reduce((sum, s) => sum + s.replace(/\s/g, '').length, 0)
  return chars / (readingSpeed(sentences.join('')) * speechRate(speed)) + sentences.length * TIMING.padSec
}

/**
 * How long one beat is read for: a sentence is split until each part fits.
 *
 * The caption of a beat is its whole narration (`server/lib/captions.ts`), in
 * at most 4 lines of 10 characters. The reference short these captions follow
 * (a frame-by-frame breakdown of one) holds a beat for 2.2 to 4.2 seconds, most of
 * them 3 to 3.7, with 3 or 4 lines of 7 to 9 characters. At 2.5 seconds a beat
 * held about 21 characters (speed 1.3), which is 2 lines: the third and fourth
 * line could never be used, and a sentence of 30 characters had to be cut in
 * three. 3.5 seconds is about 30 characters at 1.3 — four short lines.
 *
 * `max` is enforced by code (`splitNarration`), not only asked of the model.
 * `min` is only a preference: a piece shorter than it is joined to its
 * neighbour when the two still fit, and a split that leaves one is avoided.
 */
const BEAT = {
  minSpeechSec: 1.5,
  targetSpeechSec: 3,
  maxSpeechSec: 3.5,
} as const

/**
 * The characters one beat holds at this speed. The storyboard prompt asks for
 * about `target`, and for no more than `max` before a sentence is split.
 */
export function beatCharacterRange(speed = 1, text = ''): { min: number; target: number; max: number } {
  const perSec = readingSpeed(text) * speechRate(speed)
  return {
    min: Math.round(BEAT.minSpeechSec * perSec),
    target: Math.round(BEAT.targetSpeechSec * perSec),
    max: Math.round(BEAT.maxSpeechSec * perSec),
  }
}

export const AUDIO = {
  sampleRate: 48000,
  /** BGM gain relative to narration, dB */
  bgmGainDb: -12,
  /**
   * The loudness every scene's voice is brought to in the export (LUFS, as
   * heard: a mono voice plays at full level in both ears), before the work's
   * and the scene's gains. Voice models speak at different levels; this keeps
   * the narration, and its distance above the BGM, the same whichever spoke.
   */
  voiceLufs: -16,
  /** The loudness of every exported video's whole sound (LUFS), as the big video sites play it. */
  exportLufs: -14,
  /** No sample of the exported sound goes above this true peak (dBTP). */
  exportPeakDb: -1,
} as const

/** A beat's on-screen length before its voice exists, at the voice's speed. */
export function estimateDurationSec(narration: string, speed = 1): number {
  const chars = narration.replace(/\s/g, '').length
  return Math.max(TIMING.minBeatSec, chars / (readingSpeed(narration) * speechRate(speed)) + TIMING.padSec)
}

export function mergeMusic(current: BriefMusic | undefined, input: BriefMusic | undefined): BriefMusic | undefined {
  if (!input) return current
  const next: BriefMusic = { ...current }
  if (input.mood !== undefined) next.mood = input.mood.trim().slice(0, 60) || undefined
  if (input.words !== undefined) next.words = input.words.trim().slice(0, 100) || undefined
  if (input.tempo !== undefined) next.tempo = input.tempo
  const kept: BriefMusic = {
    ...(next.mood ? { mood: next.mood } : {}),
    ...(next.tempo ? { tempo: next.tempo } : {}),
    ...(next.words ? { words: next.words } : {}),
  }
  return Object.keys(kept).length > 0 ? kept : undefined
}
