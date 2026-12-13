/**
 * A width for `mapLimit` that a run can narrow while it is going: when the
 * provider says "too many requests", the rest of that run goes at half the
 * width (never below 1). It is per run and only ever goes down; a new run
 * starts at its full width again.
 *
 * Several calls that were already in flight get the same answer at the same
 * moment, and must not halve it again and again: each call takes `watch()`
 * when it starts, and the notice it returns only counts while no one has
 * narrowed the width since that call began.
 */
export interface AdaptiveLimit {
  (): number
  /** For one call about to start; call the result on every 429 that call sees. */
  watch(): () => void
}

export function adaptiveLimit(initial: number): AdaptiveLimit {
  let width = Math.max(1, Math.floor(initial) || 1)
  let epoch = 0
  const limit = (() => width) as AdaptiveLimit
  limit.watch = () => {
    const mine = epoch
    return () => {
      if (mine !== epoch) return
      epoch += 1
      width = Math.max(1, Math.floor(width / 2))
    }
  }
  return limit
}

/**
 * Runs `fn` over `items`, at most `limit` of them in flight at a time.
 *
 * `limit` may be a function: it is asked again before each new item, and when
 * it has fallen, the lanes above the new width stop after the item they are on
 * (nothing in flight is cut short).
 *
 * Results come back in the order of `items`, never in completion order, so a
 * caller can zip them back onto its input. The first rejection is propagated
 * (no new item is started after it) exactly like `Promise.all`; work already in
 * flight is left to settle.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number | (() => number),
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  if (items.length === 0) return results

  // A nonsense limit (0, NaN, a fraction) means "one at a time" rather than an
  // exception: this sits between a user-set env var and a paid API.
  const widthNow = (): number => Math.max(1, Math.floor(typeof limit === 'function' ? limit() : limit) || 1)
  const width = Math.min(widthNow(), items.length)

  let next = 0
  let broken = false
  const worker = async (lane: number): Promise<void> => {
    for (;;) {
      // Lane 0 never retires, so a narrowed width still finishes the list.
      if (lane >= widthNow()) return
      const index = next++
      if (broken || index >= items.length) return
      try {
        results[index] = await fn(items[index], index)
      } catch (err) {
        // One failure stops the pool: whatever is wrong (a bad key, a provider
        // that is down) is about to be wrong for every remaining item too.
        broken = true
        throw err
      }
    }
  }

  const settled = await Promise.allSettled(Array.from({ length: width }, (_, lane) => worker(lane)))
  const failed = settled.find(result => result.status === 'rejected')
  if (failed?.status === 'rejected') throw failed.reason
  return results
}
