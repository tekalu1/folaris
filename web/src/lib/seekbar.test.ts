import { describe, expect, it } from 'vitest'
import { frameAtSeekbarX, seekbarIndexAt, seekbarXAtFrame } from './seekbar'

const pieces = [
  { from: 0, to: 120 },
  { from: 120, to: 270 },
  { from: 270, to: 360 },
]

describe("seek bar geometry", () => {
  it("scales widths by duration", () => {
    const usable = 368 - 2 * 2
    expect(seekbarXAtFrame(pieces, 360, 368, 2, 0)).toBe(0)
    expect(seekbarXAtFrame(pieces, 360, 368, 2, 60)).toBeCloseTo(usable / 6)
    expect(seekbarXAtFrame(pieces, 360, 368, 2, 120)).toBeCloseTo(usable / 3 + 2)
    expect(seekbarXAtFrame(pieces, 360, 368, 2, 360)).toBeCloseTo(368)
  })

  it("interpolates within scenes", () => {
    const usable = 368 - 2 * 2
    const firstEnd = usable / 3
    expect(frameAtSeekbarX(pieces, 360, 368, 2, firstEnd + 1)).toBe(120)
    const secondStart = firstEnd + 2
    const secondWidth = usable * (150 / 360)
    expect(frameAtSeekbarX(pieces, 360, 368, 2, secondStart + secondWidth / 2)).toBeCloseTo(195)
    expect(frameAtSeekbarX(pieces, 360, 368, 2, 368)).toBe(360)
  })

  it("resolves boundaries", () => {
    expect(seekbarIndexAt(pieces, 119)).toBe(0)
    expect(seekbarIndexAt(pieces, 120)).toBe(1)
    expect(seekbarIndexAt(pieces, 360)).toBe(2)
  })
})
