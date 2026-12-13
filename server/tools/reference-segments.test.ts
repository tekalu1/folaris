import { expect, it } from 'vitest'
import { checkCoverage, referenceSegments } from './reference-segments'

const range = (startSec: number, endSec: number) => ({startSec, endSec})

it("includes the final 18 seconds", () => {
  const segments = referenceSegments(498)
  expect(segments).toEqual([range(0, 240), range(240, 480), range(480, 498)])
  expect(checkCoverage(range(0, 498), segments)).toBeUndefined()
  expect(checkCoverage(segments[2], [range(0, 18)])).toBe('outside')
})

it.each([NaN, Infinity, 0, -1])('Invalid duration %s  rejected', duration => {
  expect(() => referenceSegments(duration)).toThrow()
})

it.each([
  [[], 'gap'],
  [[range(1, 498)], 'gap'],
  [[range(0, 357)], 'gap'],
  [[range(0, 797.917)], 'outside'],
  [[range(0, 240), range(240.01, 498)], 'gap'],
  [[range(0, 240), range(239, 498)], 'overlap'],
  [[range(0, 240), range(240, 239)], 'invalid_time'],
  [[range(0, 0)], 'invalid_time'],
  [[range(0, NaN)], 'invalid_time'],
] as const)('Bounds・Order・Check boundaries %j', (parts, error) => {
  expect(checkCoverage(range(0, 498), parts)).toBe(error)
})
