import { CODROPS_HUB } from '../../shared/references'


export interface DesignCandidate {
  title: string
  url: string
  preview?: string
  tags: string[]
  host: typeof CODROPS_HUB
}

const HUB = 'https://tympanus.net/codrops/hub/'
const UA = 'Folaris-RefFinder/1.0 (reference links only)'
const KEEP_MS = 6 * 3_600_000
const GAP_MS = 1_000
const PAGE_BYTES = 3_000_000

const pages = new Map<string, { at: number; items: DesignCandidate[] }>()
let lastFetch = 0

export function forgetDesignPages(): void {
  pages.clear()
  lastFetch = 0
}

function decode(text: string): string {
  return text
    .replace(/&#8217;|&#039;|&#39;/g, "'")
    .replace(/&#8211;/g, '–')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function httpUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  try {
    const u = new URL(decode(raw), HUB)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined
  } catch {
    return undefined
  }
}

export function hubCandidates(html: string): DesignCandidate[] {
  const out: DesignCandidate[] = []
  for (const [, block] of html.matchAll(/<article\b[^>]*class="[^"]*\bdemo-card\b[^"]*"[^>]*>([\s\S]*?)<\/article>/g)) {
    const url = httpUrl(/<a\b[^>]*class="[^"]*demo-card__thumb-img[^"]*"[^>]*href="([^"]+)"/.exec(block!)?.[1]
      ?? /<a\b[^>]*href="([^"]+)"[^>]*class="[^"]*demo-card__thumb-img/.exec(block!)?.[1])
    const title = decode(/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(block!)?.[1] ?? '')
    if (!url || !title || out.some((c) => c.url === url)) continue
    const preview = httpUrl(/\bposter="([^"]+)"/.exec(block!)?.[1] ?? /<img\b[^>]*\bsrc="([^"]+)"/.exec(block!)?.[1])
    const tags = [...block!.matchAll(/href="[^"]*\/hub\/tag\/([a-z0-9-]+)"[^>]*>([^<]*)</g)]
      .flatMap(([, slug, text]) => [slug!, decode(text!).toLowerCase()])
      .filter((tag, i, all) => tag && all.indexOf(tag) === i)
    out.push({ title, url, ...(preview ? { preview } : {}), tags, host: CODROPS_HUB })
  }
  return out
}

async function readPage(url: string, signal?: AbortSignal): Promise<DesignCandidate[]> {
  const kept = pages.get(url)
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.items
  const wait = lastFetch + GAP_MS - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  lastFetch = Date.now()
  const timeout = AbortSignal.timeout(15_000)
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (res.status === 404) {
    await res.body?.cancel()
    pages.set(url, { at: Date.now(), items: [] })
    return []
  }
  if (!res.ok) {
    await res.body?.cancel()
    throw new Error(`Codrops hub: ${res.status}`)
  }
  const html = await res.text()
  const items = hubCandidates(html.slice(0, PAGE_BYTES))
  pages.set(url, { at: Date.now(), items })
  return items
}

export function designWords(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9][a-z0-9-]*[a-z0-9]|[a-z0-9]/g) ?? []
  return [...new Set(words.filter((w) => w.length >= 2))]
}

function scoreOf(item: DesignCandidate, words: string[]): number {
  const hay = `${item.title.toLowerCase()} ${item.tags.join(' ')}`
  return words.filter((w) => item.tags.includes(w) || hay.includes(w)).length
}

export async function searchDesign(words: string[], signal?: AbortSignal): Promise<DesignCandidate[]> {
  if (!words.length) return []
  const top = await readPage(HUB, signal)
  const first = words[0]!
  const tagged = /^[a-z0-9-]{2,40}$/.test(first) ? await readPage(`${HUB}tag/${first}`, signal).catch(() => []) : []
  const seen = new Set<string>()
  const ranked: { item: DesignCandidate; score: number; order: number }[] = []
  for (const [order, item] of [...top, ...tagged].entries()) {
    if (seen.has(item.url)) continue
    seen.add(item.url)
    const score = scoreOf(item, words) + (tagged.includes(item) ? 1 : 0)
    if (score > 0) ranked.push({ item, score, order })
  }
  return ranked.sort((a, b) => b.score - a.score || a.order - b.order).map((r) => r.item)
}
