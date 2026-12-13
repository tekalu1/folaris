import { describe, expect, it } from 'vitest'
import { adaptiveLimit, mapLimit } from './pool'

/** Resolves after a turn of the event loop, so overlap is observable. */
function tick(ms = 0): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

describe('mapLimit', () => {
  it('never runs more than `limit` at a time', async () => {
    let inFlight = 0
    let peak = 0
    await mapLimit(Array.from({ length: 20 }, (_, i) => i), 3, async () => {
      peak = Math.max(peak, ++inFlight)
      await tick(5)
      inFlight--
    })
    expect(peak).toBe(3)
    expect(inFlight).toBe(0)
  })

  it('does actually run them in parallel', async () => {
    const started = Date.now()
    await mapLimit([1, 2, 3, 4, 5, 6], 3, async () => {
      await tick(40)
    })
    // Serially this would be 6 × 40 ms; in three lanes it is two rounds.
    expect(Date.now() - started).toBeLessThan(200)
  })

  it('returns results in input order, whatever the completion order', async () => {
    const items = [30, 5, 20, 0, 10]
    const finished: number[] = []
    const out = await mapLimit(items, 5, async (ms) => {
      await tick(ms)
      finished.push(ms)
      return `#${ms}`
    })
    expect(out).toEqual(['#30', '#5', '#20', '#0', '#10'])
    // The point of the assertion above: they did not finish in that order.
    expect(finished).not.toEqual(items)
  })

  it('passes the index of each item', async () => {
    const out = await mapLimit(['a', 'b', 'c'], 2, async (item, i) => `${i}${item}`)
    expect(out).toEqual(['0a', '1b', '2c'])
  })

  it('treats a nonsense limit as one at a time', async () => {
    let peak = 0
    let inFlight = 0
    for (const limit of [0, -4, Number.NaN, 0.5]) {
      await mapLimit([1, 2, 3], limit, async () => {
        peak = Math.max(peak, ++inFlight)
        await tick(1)
        inFlight--
      })
    }
    expect(peak).toBe(1)
  })

  it('is a no-op on an empty list', async () => {
    expect(await mapLimit([], 4, async () => 'never')).toEqual([])
  })

  it('propagates the first rejection and starts nothing new after it', async () => {
    const seen: number[] = []
    await expect(
      mapLimit([1, 2, 3, 4, 5, 6], 2, async (n) => {
        seen.push(n)
        await tick(5)
        if (n === 2) throw new Error('boom')
        return n
      }),
    ).rejects.toThrow('boom')
    await tick(30)
    // The two lanes were busy with 1 and 2; only 1's lane could pick up more.
    expect(seen.length).toBeLessThan(6)
  })
})

describe('adaptiveLimit', () => {
  it('halves on a notice, never below 1, and ignores a notice from before the last halving', () => {
    const width = adaptiveLimit(8)
    const early = width.watch()
    const other = width.watch()
    early()
    expect(width()).toBe(4)
    other() // the same answer to a call that was already in flight
    expect(width()).toBe(4)
    width.watch()()
    expect(width()).toBe(2)
    width.watch()()
    width.watch()()
    expect(width()).toBe(1)
  })

  it('keeps a run at its width until a 429, then narrows only the rest of that run', async () => {
    const width = adaptiveLimit(6)
    let inFlight = 0
    const peaks: number[] = []
    await mapLimit(Array.from({ length: 24 }, (_, i) => i), width, async (i) => {
      const notice = width.watch()
      inFlight++
      peaks.push(inFlight)
      await tick(5)
      // The first item meets the 429 once the whole first wave is under way;
      // the five beside it are left to finish.
      if (i === 0) notice()
      inFlight--
    })
    expect(Math.max(...peaks.slice(0, 6))).toBe(6)
    // The lanes cut off by the 429 finish the item they are on (so the items
    // right after the first wave can still overlap them); once those are done,
    // nothing runs above the halved width.
    expect(Math.max(...peaks.slice(12))).toBeLessThanOrEqual(3)
    expect(width()).toBe(3)
    // Another run starts at full width again.
    expect(adaptiveLimit(6)()).toBe(6)
  })
})
