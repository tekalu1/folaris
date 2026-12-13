import { describe, expect, it } from 'vitest'
import { VOICE_GAIN, sceneVoiceVolume, voiceGainDb } from './style'

describe('voice volume', () => {
  it('keeps a dB value inside the range, in steps of half a dB', () => {
    expect(voiceGainDb(undefined)).toBe(0)
    expect(voiceGainDb(Number.NaN)).toBe(0)
    expect(voiceGainDb(2.2)).toBe(2)
    expect(voiceGainDb(2.3)).toBe(2.5)
    expect(voiceGainDb(99)).toBe(VOICE_GAIN.max)
    expect(voiceGainDb(-99)).toBe(VOICE_GAIN.min)
  })

  it('adds the work volume and the scene volume in dB, and plays 1 when both are 0', () => {
    expect(sceneVoiceVolume()).toBe(1)
    expect(sceneVoiceVolume(0, 0)).toBe(1)
    expect(sceneVoiceVolume(6, undefined)).toBeCloseTo(1.995, 3)
    expect(sceneVoiceVolume(-6, 6)).toBeCloseTo(1, 6)
    expect(sceneVoiceVolume(undefined, -20)).toBeCloseTo(0.1, 6)
  })
})
