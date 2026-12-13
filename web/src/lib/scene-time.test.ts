import { describe, expect, it } from 'vitest'
import { sceneAt, sceneStarts } from './scene-time'

describe("scene timing", () => {
  const starts = sceneStarts([30, 20, 45])

  it("accumulates start frames", () => {
    expect(starts).toEqual([0, 30, 50, 95])
  })

  it("looks up scenes by frame", () => {
    expect([0, 29, 30, 49, 50, 94, 95, 500].map((f) => sceneAt(starts, f))).toEqual([0, 0, 1, 1, 2, 2, 2, 2])
    expect(sceneAt([0], 10)).toBe(0)
  })
})
