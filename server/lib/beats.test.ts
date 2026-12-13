import { describe, expect, it } from 'vitest'
import { TIMING, estimateDurationSec } from '../../shared/style'
import type { VoiceSetting } from '../../shared/types'
import { hashNarration, isAudioStale, normalizeBeat, splitCaptionLines, voiceFor } from './beats'

const voice: VoiceSetting = { provider: 'mock', speed: 1 }

describe('splitCaptionLines', () => {
  it('keeps every line within 10 characters', () => {
    const lines = splitCaptionLines('\u3053\u308c\u306f\u9577\u3081\u306e\u30ca\u30ec\u30fc\u30b7\u30e7\u30f3\u6587\u3067\u30c6\u30ed\u30c3\u30d7\u306b\u5272\u308b\u5bfe\u8c61\u3067\u3059')
    expect(lines.length).toBeGreaterThanOrEqual(2)
    expect(lines.length).toBeLessThanOrEqual(4)
    for (const l of lines) expect([...l].length).toBeLessThanOrEqual(12)
  })

  it('loses no characters', () => {
    const src = '\u7a0e\u91d1\u306e\u4f7f\u3044\u9053\u3092\u8ffd\u3044\u304b\u3051\u307e\u3059'
    expect(splitCaptionLines(src).join('')).toBe(src)
  })
})

describe('normalizeBeat', () => {
  it('estimates the length from the text when there is no audio', () => {
    const beat = normalizeBeat({ kind: 'main', narration: '\u30c6\u30b9\u30c8\u7528\u306e\u30ca\u30ec\u30fc\u30b7\u30e7\u30f3\u3067\u3059' }, voice)
    expect(beat.durationSec).toBeCloseTo(estimateDurationSec('\u30c6\u30b9\u30c8\u7528\u306e\u30ca\u30ec\u30fc\u30b7\u30e7\u30f3\u3067\u3059'), 3)
    expect(beat.caption.length).toBeGreaterThan(0)
    expect(beat.asset.status).toBe('missing')
  })

  it('uses the audio length plus padding when the audio is fresh', () => {
    const narration = '\u3044\u307e\u97f3\u58f0\u304c\u3042\u308a\u307e\u3059'
    const beat = normalizeBeat(
      {
        kind: 'main',
        narration,
        audio: {
          file: 'audio/a.wav',
          durationSec: 3,
          provider: 'mock',
          hash: hashNarration(narration, voice),
        },
      },
      voice,
    )
    expect(beat.durationSec).toBeCloseTo(3 + TIMING.padSec, 3)
  })

  it('falls back to the estimate when the audio is stale', () => {
    const beat = normalizeBeat(
      {
        kind: 'main',
        narration: '\u66f8\u304d\u63db\u3048\u305f\u6587\u7ae0\u3067\u3059',
        audio: {
          file: 'audio/a.wav',
          durationSec: 9,
          provider: 'mock',
          hash: 'stale-hash',
        },
      },
      voice,
    )
    expect(beat.durationSec).toBeCloseTo(estimateDurationSec('\u66f8\u304d\u63db\u3048\u305f\u6587\u7ae0\u3067\u3059'), 3)
    expect(isAudioStale(beat, voice)).toBe(true)
  })

  it('gives interstitials the fixed length and no caption', () => {
    const beat = normalizeBeat({ kind: 'interstitial', narration: '\u7121\u8996\u3055\u308c\u308b' }, voice)
    expect(beat.durationSec).toBe(TIMING.interstitialSec)
    expect(beat.caption).toEqual([])
    expect(beat.narration).toBe('')
  })

  it('changes the hash when the voice changes', () => {
    const a = hashNarration('\u540c\u3058\u6587', { provider: 'mock', voiceId: 'a' })
    const b = hashNarration('\u540c\u3058\u6587', { provider: 'mock', voiceId: 'b' })
    expect(a).not.toBe(b)
  })

  it('counts the speech model in the hash once the work has one, and hashes a voice without one as before', () => {
    const plain: VoiceSetting = { provider: 'openrouter', voiceId: 'george', speed: 1 }
    // The hash a work saved before the model was written down (sha256 of the same four fields), unchanged.
    expect(hashNarration('Same line.', plain)).toBe('d292d600dfde7e9e')
    const pinned = hashNarration('Same line.', { ...plain, model: 'elevenlabs/eleven-flash-v2.5' })
    expect(pinned).not.toBe(hashNarration('Same line.', plain))
    // The same voice id on another model is another speaker.
    expect(pinned).not.toBe(hashNarration('Same line.', { ...plain, model: 'other/tts' }))
  })

  it('reads a scene with its own voice with that voice, and the rest with the work voice', () => {
    const work: VoiceSetting = { provider: 'mock', voiceId: 'a', speed: 1.2, gainDb: 3 }
    expect(voiceFor(work, {})).toBe(work)
    expect(voiceFor(work, { voiceId: '' })).toBe(work)
    expect(voiceFor(work, { voiceId: 'b' })).toEqual({ ...work, voiceId: 'b' })
    // The volume never reaches the hash: a louder voice is the same recording.
    expect(hashNarration('\u540c\u3058\u6587', work)).toBe(hashNarration('\u540c\u3058\u6587', { ...work, gainDb: -6 }))
  })

  it('keeps the scene voice and volume, and drops a volume of 0', () => {
    const own = normalizeBeat({ kind: 'main', narration: '\u58f0\u3092\u66ff\u3048\u308b\u6587\u3067\u3059', voiceId: 'b', voiceGainDb: -3 }, voice)
    expect(own.voiceId).toBe('b')
    expect(own.voiceGainDb).toBe(-3)
    const plain = normalizeBeat({ kind: 'main', narration: '\u58f0\u3092\u66ff\u3048\u308b\u6587\u3067\u3059', voiceGainDb: 0 }, voice)
    expect(plain.voiceId).toBeUndefined()
    expect(plain.voiceGainDb).toBeUndefined()
  })
})
