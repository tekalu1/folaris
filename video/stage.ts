/**
 * What a document video draws across scenes, found from the scenes themselves (`server/artifacts/compose.ts`
 * runs it after the pages are back on their beats, so the preview and the export get the same):
 *
 * - the first scene gets the opening (`video/hook-layout.ts`): the video's cited pages behind its first
 *   sentence, the pages of the first sentence's own finding first;
 * - after it, two sentences in a row that cite two different pages for the same finding become one
 *   contrast (`video/versus-layout.ts`): the first page stays on screen while the second arrives. Its
 *   labels come from the two pages' documents, never from what the sentences say.
 *
 * Nothing here knows what the documents are. A video without cited pages is returned as it was.
 */
import type { Beat } from '../shared/types'
import type { PageScene } from './page-layout'
import { versusLabels } from './versus-layout'

const said = (b: Beat) => b.caption.map(l => l.text).join(' ').trim() || b.narration.trim()

/** A word as compared: lower case, letters and digits only. */
const bare = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const wordsOf = (s: string) => new Set(s.split(/\s+/).map(bare).filter(Boolean))

/**
 * The word of the first sentence that its finding's other sentences say again and the rest of the video
 * does not (`Could the moon hold water?` → `water` when the next two sentences are about water and the
 * moon comes up elsewhere too): what the video is about to show. Nothing when no word stands out.
 */
export function keyWord(text: string, same: readonly string[], rest: readonly string[]): string | undefined {
  const [inside, outside] = [same.map(wordsOf), rest.map(wordsOf)]
  let best: { word: string; score: number } | undefined
  for (const word of wordsOf(text)) {
    const score = inside.filter(s => s.has(word)).length - outside.filter(s => s.has(word)).length
    if (score > 0 && (!best || score > best.score || (score === best.score && word.length > best.word.length))) best = { word, score }
  }
  return best?.word
}

/** `facts[i]` is the findings beat `i` says (its spec's `factIds`). */
export function staged(beats: readonly Beat[], facts: readonly (readonly string[] | undefined)[]): Beat[] {
  const out = [...beats]
  const lead = out[0]
  const text = lead ? said(lead) : ''
  const hooked = !!lead && lead.kind === 'main' && !lead.asset.count && !!text && out.some(b => b.asset.page)
  // The opening's scene is the opening's: a contrast starts after it.
  for (let i = hooked ? 1 : 0; i + 1 < out.length; i++) {
    const a = out[i]!
    const b = out[i + 1]!
    const fact = facts[i]?.[0]
    const [first, second] = [a.asset.page, b.asset.page]
    if (!first || !second || !fact || facts[i + 1]?.[0] !== fact || first.file === second.file) continue
    const pages = [first, second] as const
    const labels = versusLabels(first.tag, second.tag)
    const beatIds = [a.id, b.id] as const
    out[i] = { ...a, asset: { ...a.asset, versus: { side: 0, pages, labels, beatIds } } }
    out[i + 1] = { ...b, asset: { ...b.asset, versus: { side: 1, pages, labels, beatIds } } }
    i++
  }
  if (!hooked) return out
  // The first sentence's finding: the sentences that cite it, the first sentence among them.
  const own = new Set(facts[0] ?? [])
  const mine = (i: number) => i === 0 || (facts[i] ?? []).some(f => own.has(f))
  const pages = new Map<string, PageScene>()
  for (const pass of [true, false]) {
    out.forEach((b, i) => {
      if (b.asset.page && mine(i) === pass && !pages.has(b.asset.page.file)) pages.set(b.asset.page.file, b.asset.page)
    })
  }
  const rest = out.slice(1)
  const key = keyWord(text, rest.filter((_, i) => mine(i + 1)).map(said), rest.filter((_, i) => !mine(i + 1)).map(said))
  const count = out.find(b => b.asset.count)?.asset.count
  out[0] = { ...lead, asset: { ...lead.asset, hook: { pages: [...pages.values()], text, ...(key ? { key } : {}), ...(count ? { reach: { pages: count.pages, requests: count.requests } } : {}) } } }
  return out
}
