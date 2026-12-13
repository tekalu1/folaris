import type { ResearchBody, ResearchFact, ResearchSource } from '../../shared/types'
import { sameSource } from '../providers/research/openrouter'

/**
 * Adding to the fact memo, not replacing it: what was there stays, a page that is already a source stays one
 * source, and a fact that says the same thing is one fact (see `research` and `save_notes`).
 */

/** Two facts are the same when they read the same apart from spacing, width and the closing 。. */
export function factKey(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, '').replace(/[。.]+$/u, '')
}

/** `f4`, `src3` — the next number not yet used. */
export function nextFreeId(prefix: string, taken: Set<string>): string {
  let n = 1
  while (taken.has(`${prefix}${n}`)) n += 1
  taken.add(`${prefix}${n}`)
  return `${prefix}${n}`
}

const MAX_WARNINGS = 20

export function mergeResearch(base: ResearchBody | undefined, add: ResearchBody): ResearchBody {
  if (!base) return add
  const sources: ResearchSource[] = [...base.sources]
  const sourceTaken = new Set(sources.map((s) => s.id))
  const renamed = new Map<string, string>()
  for (const source of add.sources) {
    const known = sources.findIndex((s) => s.url === source.url || sameSource(s.url, source.url))
    if (known >= 0) {
      renamed.set(source.id, sources[known].id)
      // Keep what was there; fill in only what it lacked.
      if (!sources[known].excerpt && source.excerpt) sources[known] = { ...sources[known], excerpt: source.excerpt }
    } else {
      const id = nextFreeId('src', sourceTaken)
      renamed.set(source.id, id)
      sources.push({ ...source, id })
    }
  }

  const facts: ResearchFact[] = [...base.facts]
  const factTaken = new Set(facts.map((f) => f.id))
  const at = new Map(facts.map((f, i) => [factKey(f.text), i]))
  for (const fact of add.facts) {
    const cited = [...new Set(fact.sourceIds.map((id) => renamed.get(id)).filter((id): id is string => !!id))]
    const same = at.get(factKey(fact.text))
    if (same === undefined) {
      at.set(factKey(fact.text), facts.length)
      facts.push({ ...fact, id: nextFreeId('f', factTaken), sourceIds: cited })
      continue
    }
    const known = facts[same]
    const sourceIds = [...new Set([...known.sourceIds, ...cited])]
    if (known.unverified && !fact.unverified) {
      // Found again and this time confirmed: the mark comes off.
      const { unverified: _u, unverifiedReason: _r, ...rest } = known
      facts[same] = { ...rest, sourceIds }
    } else {
      facts[same] = { ...known, sourceIds }
    }
  }

  const warnings = [...new Set([...(base.warnings ?? []), ...(add.warnings ?? [])])].slice(-MAX_WARNINGS)
  return {
    queries: [...new Set([...base.queries, ...add.queries])],
    sources,
    facts,
    ...(warnings.length ? { warnings } : {}),
    ...(base.plan ? { plan: base.plan } : {}),
  }
}
