import { expect, it } from 'vitest'
import { newPolicy, recentBars, removePolicy, selectionKeyForScene, updatePolicy } from './reference-policy'

it("compares recent videos chronologically", () => {
  const recent = Array.from({ length: 20 }, (_, i) => ({ videoId: String(i), views: i + 1 }))
  const bars = recentBars({ recent }, '4')
  expect(bars).toHaveLength(20)
  expect(bars[0]?.views).toBe(20)
  expect(bars.filter(b => b.target)).toEqual([{ videoId: '4', views: 5, height: 25, target: true }])
})

it("handles incomplete comparisons", () => {
  expect(recentBars({ views: 99, recent: [{ videoId: 'a' }, { videoId: 'b', views: 0 }] }, 'c'))
    .toEqual([{ videoId: 'b', views: 0, height: 0, target: false }])
})

it("selects the first matching evidence", () => {
  const scenes = [{ id: 'b', parts: [{ startSec: 3, endSec: 6 }] }]
  expect(selectionKeyForScene(scenes, 'b')).toBe(JSON.stringify(['b', 3, 6]))
  expect(selectionKeyForScene(scenes, 'a')).toBeNull()
})

it("persists policy edits", () => {
  const a = { ...newPolicy([], 's1'), instruction: 'intro' }
  const b = newPolicy([a], 's3')
  const change = { instruction: 'pause', target: '2' }
  const edited = updatePolicy([a, b], b.id, change)
  expect(edited[0]).toEqual(a)
  expect(JSON.parse(JSON.stringify(removePolicy(edited, a.id)))).toEqual([{ ...b, ...change }])
})
