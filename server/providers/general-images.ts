import type { MediaCandidate } from '../../shared/types'


const DRAWING_WORDS =
  /^(\u5199\u771f|\u753b\u50cf|\u6620\u50cf|\u52d5\u753b|\u98a8\u666f|\u69d8\u5b50|\u80cc\u666f|\u5168\u4f53|\u90e8\u5206|\u63a5\u5199|\u4fef\u77b0|\u9060\u666f|\u8fd1\u666f)$/

const KANJI = /[\u4e00-\u9fff\u3005\u3007\u303b]{2,}/g
const KATAKANA = /[\u30a1-\u30fa\u30fc\u30fd\u30fe]{2,}/g
const LATIN = /[a-z0-9]{3,}/g

export function searchWords(...queries: (string | undefined)[]): string[][] {
  const groups: string[][] = []
  const seen = new Set<string>()
  const add = (word: string, variants: string[]): void => {
    if (!word || DRAWING_WORDS.test(word) || seen.has(word)) return
    seen.add(word)
    groups.push(variants)
  }
  for (const query of queries) {
    const text = (query ?? '').trim()
    if (!text) continue
    for (const match of text.matchAll(KANJI)) {
      const word = match[0].replace(/(\u5199\u771f|\u753b\u50cf|\u6620\u50cf|\u52d5\u753b)$/, '')
      if (word.length >= 3) add(word, [word, word.slice(0, 2)])
      else if (word.length === 2) add(word, [word])
    }
    for (const match of text.matchAll(KATAKANA)) add(match[0], [match[0]])
    for (const match of text.toLowerCase().matchAll(LATIN)) add(match[0], [match[0]])
  }
  return groups
}

export function shortJapanese(query: string): string {
  return searchWords(query)
    .map((variants) => variants[0])
    .filter((word) => !/^[a-z0-9]+$/.test(word))
    .slice(0, 3)
    .join(' ')
}

export function relevance(text: string, words: string[][]): number {
  if (!words.length) return 1
  const hay = text.toLowerCase()
  return words.filter((variants) => variants.some((v) => hay.includes(v))).length / words.length
}

export function titleCovers(text: string, words: string[][]): boolean {
  if (!words.length) return true
  const hay = text.toLowerCase()
  return words.every((variants) => variants.some((v) => hay.includes(v.toLowerCase())))
}

const OFF_THEME: { title: RegExp; context: RegExp }[] = [
  { title: /\bancient\b/i, context: /ancient|\u53e4\u4ee3|\u907a\u8de1/i },
  { title: /\b(?:ad|bc|bce|ce)\b/i, context: /\b(?:ad|bc|bce|ce)\b|\u7d00\u5143|\u53e4\u4ee3/i },
  { title: /\bmuseum\b/i, context: /museum|\u535a\u7269\u9928|\u7f8e\u8853\u9928/i },
  { title: /\bpottery\b/i, context: /pottery|ceramic|\u571f\u5668|\u9676\u5668|\u713c\u304d\u7269/i },
  { title: /\bmug ?shots?\b/i, context: /mug ?shots?|\u30de\u30b0\u30b7\u30e7\u30c3\u30c8|\u9854\u5199\u771f/i },
  { title: /\bartifact\b/i, context: /artifact|\u907a\u7269|\u51fa\u571f\u54c1/i },
  { title: /\bearthenware\b/i, context: /earthenware|\u571f\u5668|\u9676\u5668/i },
  { title: /\bstill lifes?\b/i, context: /still life|\u9759\u7269/i },
]

export function offThemeWord(text: string, context: string): string | undefined {
  for (const { title, context: allowed } of OFF_THEME) {
    const found = text.match(title)
    if (found && !allowed.test(context)) return found[0]
  }
  return undefined
}

const COLLAGE_WORDS =
  /collage|montage|banner|bnr|ogp|eyecatch|eye-catch|thumbnail|sprite|logo|icon|favicon|\u30b3\u30e9\u30fc\u30b8\u30e5|\u30d0\u30ca\u30fc|\u30ed\u30b4|\u30a2\u30a4\u30ad\u30e3\u30c3\u30c1|\u30b5\u30e0\u30cd|\u307e\u3068\u3081|\u30e9\u30f3\u30ad\u30f3\u30b0|\u7279\u96c6|\u4e00\u89a7|\u30ad\u30e3\u30f3\u30da\u30fc\u30f3|\u304a\u3059\u3059\u3081|\u53b3\u9078|[0-9０-９]+\u9078/i
const COLLAGE_PENALTY = 0.25
const DIAGRAM_PENALTY = 0.5

export function generalScore(
  candidate: Pick<MediaCandidate, 'title' | 'url' | 'sourceUrl'>,
  words: string[][],
): number {
  const text = `${candidate.title} ${candidate.url} ${candidate.sourceUrl}`
  return (
    relevance(text, words) *
    (COLLAGE_WORDS.test(text) ? COLLAGE_PENALTY : 1) *
    (/\.(png|gif|svg)(?:[?#]|$)/i.test(candidate.url) ? DIAGRAM_PENALTY : 1)
  )
}

export const WEAK_SCORE = 0.2

export interface RankedCandidate<T> {
  item: T
  score: number
  rank: number
}

export function rankGeneral<T extends Pick<MediaCandidate, 'title' | 'url' | 'sourceUrl'>>(
  candidates: T[],
  ...queries: (string | undefined)[]
): RankedCandidate<T>[] {
  const words = searchWords(...queries)
  return candidates
    .map((item, index) => ({ item, score: generalScore(item, words), rank: index + 1 }))
    .sort((a, b) => b.score - a.score)
}

export function videoScore(title: string, query: string): number {
  const pairs = new Set<string>()
  for (const run of kana(query).split(/[\s、。・,.!?！？「」（）()【】\[\]]+/)) {
    const chars = [...run.trim()]
    for (let i = 0; i + 1 < chars.length; i++) pairs.add(chars[i] + chars[i + 1])
  }
  if (pairs.size === 0) return 1
  const hay = kana(title)
  let hit = 0
  for (const pair of pairs) if (hay.includes(pair)) hit += 1
  return hit / pairs.size
}

function kana(text: string): string {
  return text.toLowerCase().replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
}

export function rankVideos<T extends Pick<MediaCandidate, 'title'>>(
  candidates: T[],
  query: string,
): RankedCandidate<T>[] {
  return candidates
    .map((item, index) => ({ item, score: videoScore(item.title, query), rank: index + 1 }))
    .sort((a, b) => b.score - a.score)
}

export function usableShape(width: number, height: number): boolean {
  if (!(width > 0) || !(height > 0)) return false
  const ratio = width / height
  return ratio <= 2.2 && ratio >= 0.4
}
