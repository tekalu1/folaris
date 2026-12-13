import { describe, expect, it } from 'vitest'
import { pseudoWave, resample } from './waveform'

describe("waveforms", () => {
  it("resamples to bar count", () => {
    expect(resample([0.1, 0.2, 0.3, 0.4], 2)).toEqual([0.1, 0.3])
    expect(resample([0.5, 1], 4)).toEqual([0.5, 0.5, 1, 1])
    expect(resample([], 3)).toEqual([0.1, 0.1, 0.1])
  })

  it("shifts the visible window", () => {
    expect(resample([1, 2, 3, 4], 2, 1)).toEqual([2, 4])
  })

  it("derives decoration from track ID", () => {
    const a = pseudoWave(40, 'abc')
    expect(pseudoWave(40, 'abc')).toEqual(a)
    expect(pseudoWave(40, 'abd')).not.toEqual(a)
    expect(a).toHaveLength(40)
    expect(Math.min(...a)).toBeGreaterThanOrEqual(0.12)
    expect(Math.max(...a)).toBeLessThanOrEqual(1)
  })
})
