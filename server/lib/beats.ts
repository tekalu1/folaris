import crypto from 'node:crypto'
import type {
  Beat,
  CaptionColor,
  CaptionLine,
  VoiceSetting,
} from '../../shared/types'
import { MOTION } from '../../shared/style'
import { holdOf, sceneSec } from '../../shared/length'
import { assetPlan } from '../../shared/pictures'
import { splitCaptionLines } from './captions'

const VALID_COLORS: CaptionColor[] = ['white', 'yellow', 'red', 'orange']

export function newId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`
}

export function newProjectId(): string {
  return newId('p')
}

export function newBeatId(): string {
  return newId('b')
}

/**
 * Identity of a synthesised audio file. When narration or voice changes the
 * hash changes and the beat's audio is considered stale. The speech model is
 * part of the voice once the work has one written down (`VoiceSetting.model`):
 * the same voice id on another model is another person. A voice without a
 * model hashes as it always did, so older works are not all stale on opening.
 */
export function hashNarration(narration: string, voice: VoiceSetting): string {
  const key = [
    narration.trim(),
    voice?.provider ?? '',
    voice?.voiceId ?? '',
    String(voice?.speed ?? 1),
    ...(voice?.model ? [voice.model] : []),
  ].join('\0')
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 16)
}

function sanitizeCaption(caption: unknown, fallback: string): CaptionLine[] {
  const lines = Array.isArray(caption) ? caption : []
  const out: CaptionLine[] = []
  for (const raw of lines) {
    if (!raw || typeof raw !== 'object') continue
    const text = String((raw as CaptionLine).text ?? '')
    const color = (raw as CaptionLine).color
    out.push({
      text,
      color: VALID_COLORS.includes(color) ? color : 'white',
    })
  }
  if (out.length === 0 && fallback.trim()) {
    return splitCaptionLines(fallback).map((text) => ({ text, color: 'white' }))
  }
  return out
}

/** The caption lines of a narration: `server/lib/captions.ts`. Kept here for the callers that import it from here. */
export { splitCaptionLines }

export function voiceFor(voice: VoiceSetting, scene: { voiceId?: string }): VoiceSetting {
  return scene.voiceId ? { ...voice, voiceId: scene.voiceId } : voice
}

/**
 * Fills in defaults and recomputes the beat's on-screen length. This is the
 * only place `durationSec` is decided; the store runs it on every save.
 */
export function normalizeBeat(beat: Partial<Beat>, voice: VoiceSetting): Beat {
  const kind: Beat['kind'] = beat.kind === 'interstitial' ? 'interstitial' : 'main'
  const narration = kind === 'interstitial' ? '' : String(beat.narration ?? '')

  const asset = {
    query: String(beat.asset?.query ?? ''),
    ...assetPlan(beat.asset),
    source: beat.asset?.source ?? 'none',
    file: beat.asset?.file,
    credit: beat.asset?.credit,
    mediaType: beat.asset?.mediaType, sourceUrl: beat.asset?.sourceUrl,
    status: beat.asset?.status ?? 'missing',
    error: beat.asset?.error,
  } as Beat['asset']
  if (!asset.file && asset.status === 'ready') asset.status = 'missing'

  let audio = kind === 'interstitial' ? undefined : beat.audio
  if (audio && audio.hash !== hashNarration(narration, voice)) {
    // Stale audio: keep the file (so the player can still use it) but do not
    // let it decide the beat length any more.
    audio = { ...audio }
  }

  const fresh =
    !!audio && audio.hash === hashNarration(narration, voice) && audio.durationSec > 0

  const holdSec = holdOf(beat.holdSec)
  const durationSec = sceneSec({ kind, narration, holdSec }, fresh ? audio!.durationSec : undefined, voice.speed)

  return {
    id: beat.id || newBeatId(),
    kind,
    narration,
    caption: kind === 'interstitial' ? [] : sanitizeCaption(beat.caption, narration),
    asset,
    audio,
    bgm: beat.bgm,
    durationSec: Math.round(durationSec * 1000) / 1000,
    ...(holdSec !== undefined ? { holdSec } : {}),
    ...(beat.voiceId ? { voiceId: beat.voiceId } : {}),
    ...(beat.voiceGainDb ? { voiceGainDb: beat.voiceGainDb } : {}),
    ...(beat.direction ? { direction: beat.direction } : {}),
    keys: beat.keys,
    transitionOut: {
      type: beat.transitionOut?.type === 'cut' ? 'cut' : 'punch_zoom',
      frames: beat.transitionOut?.frames ?? MOTION.punchFrames,
    },
  }
}

/** True when the beat needs (re)synthesis for the given voice. */
export function isAudioStale(beat: Beat, voice: VoiceSetting): boolean {
  if (beat.kind === 'interstitial') return false
  if (!beat.narration.trim()) return false
  if (!beat.audio) return true
  return beat.audio.hash !== hashNarration(beat.narration, voice)
}
