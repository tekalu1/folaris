import fs from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '../../lib/errors'
import { abortableDelay, activitySignal, checkActivity } from '../../lib/activity'
import type { Format, ImagePick } from '../../../shared/types'
import { cropKept, croppedSize } from '../../lib/crop'
import type { BrowseProvider } from '../index'
import { agentBrowser } from './agent-browser'
import { offThemeWord, relevance, searchWords, titleCovers } from '../general-images'
import { ensureDir } from '../../lib/ensure-dir'


const UA = 'Folaris/0.1 (contact: local)'
const TIMEOUT_MS = 30_000
/**
 * Anything smaller cannot fill a 1080×1920 frame without visible mush —
 * measured on the 9:16 crop, which is all of the picture that is ever seen.
 */
const MIN_LONG_EDGE = 1000
/** How many candidates we are willing to download before giving up. */
const MAX_DOWNLOADS = 3
const PAGE_SIZE = 20

const NO_RESULT = (): AppError =>
  new AppError('no_result', 'No matching images.', 404)

export interface Candidate {
  source: 'commons' | 'openverse'
  title: string
  author: string
  /** Human readable licence, e.g. `CC BY-SA 4.0`. */
  license: string
  /** The description page a human should visit; goes into `credit`. */
  pageUrl: string
  /** What we actually download (a 1600px thumbnail where one exists). */
  fileUrl: string
  width: number
  height: number
  /** 1-based position in the source's own relevance order. */
  rank: number
  /** Title plus file name — what the subject's name is looked for in. */
  searchText: string
  /** `image/jpeg` or `image/png`; a raster PNG is usually a diagram. */
  mime: string
  /** The year the work is dated, when the source says so. */
  year?: number
}

/* ---------------------------------------------------------------- licences */

/**
 * Public domain, CC0 and the two attribution licences — the set that allows
 * commercial use *and* modification. Everything else (NC, ND, GFDL, "fair
 * use", missing) is dropped: this footage gets published.
 */
export function licenseAllowed(short: string | undefined): boolean {
  const s = (short ?? '').trim()
  if (!s) return false
  if (/^public domain\b/i.test(s)) return true
  if (/^cc0\b/i.test(s)) return true
  if (/^pdm\b/i.test(s)) return true // Public Domain Mark
  // "CC BY 4.0" / "CC BY-SA 3.0" — but never "CC BY-NC…" or "CC BY-ND…".
  return /^cc[\s-]by(-sa)?[\s-]?\d/i.test(s)
}

/** Openverse reports the licence as a slug + version (`by-sa`, `4.0`). */
export function openverseLicense(slug: string, version: string): string {
  const s = slug.trim().toLowerCase()
  const v = version.trim()
  if (s === 'cc0') return v ? `CC0 ${v}` : 'CC0'
  if (s === 'pdm') return 'Public domain'
  return `CC ${s.toUpperCase()}${v ? ` ${v}` : ''}`
}

/* ------------------------------------------------------------------ picking */

/**
 * Bigger is better, but only up to a point. 1080×1920 is 2.07 MP, and a crop
 * throws some of the source away, so 3 MP is already more than the frame can
 * show. Everything above it used to keep scoring higher, which handed the top
 * spot to whatever museum had scanned the largest sheet of paper.
 */
const AREA_CAP = 3_000_000
const TITLE_BONUS = 2.5
/**
 * The source's own relevance order is the only judgement of *meaning* we get
 * for free, and Commons' is good. At 0.02 it was worth almost nothing (rank 20
 * still kept 0.72, so 1.4× the area beat it), which is how a poster at rank 4
 * and a map at rank 7 came first. At 0.15 rank 10 keeps 0.43: a lower hit now
 * has to be clearly better, not merely larger.
 */
const RANK_DECAY = 0.15
const GENRE_PENALTY = 0.25
const GENRE_WORDS =
  /poster|plakat|affiche|placard|broadside|leaflet|pamphlet|advert|woodcut|woodblock|engraving|lithograph|etching|drawing|illustration|diagram|chart|graph|infographic|collage|montage|\bmap\b|\bmapa\b|\bkarte\b|\bcarte\b|logo|coat of arms|title page|manuscript|screenshot|\u30dd\u30b9\u30bf\u30fc|\u5730\u56f3|\u56f3\u89e3|\u56f3\u8868|\u7248\u753b|\u30ed\u30b4|\u633f\u7d75|\u30b3\u30e9\u30fc\u30b8\u30e5/i
const DIAGRAM_MIME_PENALTY = 0.35
/**
 * Before colour photography was ordinary, and so before anything that sits
 * behind a modern short without looking like an exhibit.
 */
const OLD_YEAR = 1970
const OLD_PENALTY = 0.4

export function queryTokens(...queries: (string | undefined)[]): string[][] {
  return searchWords(...queries)
}

function score(c: Candidate, tokens: string[][] = [], format?: Format): number {
  const title = (c.searchText || c.title).toLowerCase()
  const area = Math.min(c.width * c.height, AREA_CAP) / AREA_CAP
  const hit = relevance(title, tokens)
  return (
    area *
    (1 + (TITLE_BONUS - 1) * hit) *
    cropKept(c.width, c.height, format) *
    (GENRE_WORDS.test(title) ? GENRE_PENALTY : 1) *
    (c.mime === 'image/png' ? DIAGRAM_MIME_PENALTY : 1) *
    (c.year !== undefined && c.year < OLD_YEAR ? OLD_PENALTY : 1) *
    (1 / (1 + RANK_DECAY * (c.rank - 1)))
  )
}

export function pickCandidates(list: Candidate[], tokens: string[][] = [], format?: Format): Candidate[] {
  return list
    .filter((c) => {
      const kept = croppedSize(c.width, c.height, format)
      return Math.max(kept.width, kept.height) >= MIN_LONG_EDGE
    })
    .sort((a, b) => score(b, tokens, format) - score(a, tokens, format))
}

/* -------------------------------------------------------------------- http */

/** One retry: these are public endpoints and a single blip must not fail a beat. */
async function getJson(url: string): Promise<unknown> {
  let lastError: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    checkActivity()
    if (attempt > 0) await abortableDelay(700, activitySignal())
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: activitySignal(AbortSignal.timeout(TIMEOUT_MS)),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.json()
    } catch (err) {
      lastError = err
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

async function download(url: string, outFile: string): Promise<void> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA },
    signal: activitySignal(AbortSignal.timeout(TIMEOUT_MS)),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const type = res.headers.get('content-type') ?? ''
  if (!/^image\/(jpeg|png)/i.test(type)) throw new Error(`unexpected type ${type}`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (bytes.length < 15_000) throw new Error('too small')
  await ensureDir(path.dirname(outFile))
  await fs.writeFile(outFile, bytes)
}

/* --------------------------------------------------------------- wikimedia */

/** Commons metadata values are HTML fragments (`<a …>Ermell</a>`). */
export function plainText(html: string | undefined): string {
  if (!html) return ''
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

export function yearOf(...values: (string | undefined)[]): number | undefined {
  for (const value of values) {
    const found = (value ?? '').match(/(?<!\d)(1[0-9]{3}|20[0-9]{2})(?!\d)/)
    if (found) return Number(found[1])
  }
  return undefined
}

function meta(extmetadata: unknown, key: string): string {
  const box = extmetadata as Record<string, { value?: unknown }> | undefined
  const value = box?.[key]?.value
  return value === undefined || value === null ? '' : plainText(String(value))
}

function commonsUrl(query: string): string {
  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: query,
    gsrlimit: String(PAGE_SIZE),
    prop: 'imageinfo',
    iiprop: 'url|size|extmetadata|mime',
    iiurlwidth: '1600',
    format: 'json',
  })
  return `https://commons.wikimedia.org/w/api.php?${params}`
}

export function parseCommons(json: unknown): Candidate[] {
  const pages = (json as { query?: { pages?: Record<string, unknown> } })?.query?.pages
  if (!pages || typeof pages !== 'object') return []
  const out: Candidate[] = []
  let position = 0
  for (const page of Object.values(pages)) {
    position++
    const p = page as { title?: string; index?: number; imageinfo?: unknown[] }
    const info = p.imageinfo?.[0] as
      | {
          mime?: string
          width?: number
          height?: number
          url?: string
          thumburl?: string
          thumbwidth?: number
          thumbheight?: number
          descriptionurl?: string
          extmetadata?: unknown
        }
      | undefined
    if (!info) continue
    // SVG / GIF / TIFF are either not photographs or not decodable by the
    // headless browser that renders the video.
    if (!/^image\/(jpeg|png)$/i.test(info.mime ?? '')) continue
    if (meta(info.extmetadata, 'Restrictions')) continue // trademarked, personality rights…
    const license = meta(info.extmetadata, 'LicenseShortName')
    if (!licenseAllowed(license)) continue

    const width = Number(info.width ?? 0)
    const height = Number(info.height ?? 0)
    const fileUrl = info.thumburl || info.url
    if (!fileUrl || !width || !height) continue

    const fileName = (p.title ?? '').replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '')
    const title = meta(info.extmetadata, 'ObjectName') || fileName
    out.push({
      source: 'commons',
      title,
      // The English caption and the Japanese file name often carry different
      // words; the subject's name only has to appear in one of them.
      searchText: `${title} ${fileName}`,
      author: meta(info.extmetadata, 'Artist') || meta(info.extmetadata, 'Credit'),
      license,
      pageUrl: info.descriptionurl ?? '',
      fileUrl,
      width,
      height,
      // `index` is the search rank; the object's key order is not.
      rank: Number(p.index ?? position),
      mime: (info.mime ?? '').toLowerCase(),
      year: yearOf(
        meta(info.extmetadata, 'DateTimeOriginal'),
        meta(info.extmetadata, 'DateTime'),
      ),
    })
  }
  return out
}

/* --------------------------------------------------------------- openverse */

function openverseUrl(query: string): string {
  const params = new URLSearchParams({
    q: query,
    license_type: 'commercial,modification',
    size: 'large',
    page_size: String(PAGE_SIZE),
  })
  return `https://api.openverse.org/v1/images/?${params}`
}

export function parseOpenverse(json: unknown): Candidate[] {
  const results = (json as { results?: unknown[] })?.results
  if (!Array.isArray(results)) return []
  const out: Candidate[] = []
  let position = 0
  for (const raw of results) {
    position++
    const r = raw as {
      title?: string
      creator?: string | null
      license?: string
      license_version?: string
      url?: string
      foreign_landing_url?: string
      filetype?: string | null
      width?: number
      height?: number
    }
    const url = r.url ?? ''
    // Openverse has no mime field on every row; the extension is reliable.
    const ext = (r.filetype || url.split('?')[0].split('.').pop() || '').toLowerCase()
    if (!['jpg', 'jpeg', 'png'].includes(ext)) continue
    const license = openverseLicense(r.license ?? '', r.license_version ?? '')
    if (!licenseAllowed(license)) continue
    const width = Number(r.width ?? 0)
    const height = Number(r.height ?? 0)
    if (!url || !width || !height) continue
    const title = (r.title ?? '').replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '')
    out.push({
      source: 'openverse',
      title,
      searchText: title,
      author: r.creator ?? '',
      license,
      pageUrl: r.foreign_landing_url ?? url,
      fileUrl: url,
      width,
      height,
      // Openverse returns its results already ordered by relevance.
      rank: position,
      mime: ext === 'png' ? 'image/png' : 'image/jpeg',
      // Openverse has no date on the row; unknown is not old.
    })
  }
  return out
}

/* ------------------------------------------------------------------ credit */

/** One line. CC BY makes naming the author an obligation, so it is never dropped. */
export function creditOf(c: Candidate): string {
  return [c.title || '(Untitled)', c.author || 'Unknown author', c.license, c.pageUrl]
    .filter(Boolean)
    .join(' / ')
}

/* ---------------------------------------------------------------- provider */

async function search(
  url: string,
  parse: (json: unknown) => Candidate[],
  tokens: string[][],
  format?: Format,
): Promise<Candidate[]> {
  try {
    return pickCandidates(parse(await getJson(url)), tokens, format)
  } catch (err) {
    // A source that is down or rate limiting must not stop the other one —
    // but it must not look like "nothing matched" in the log either.
    // eslint-disable-next-line no-console
    console.error('[browse] Search failed', url, err)
    return []
  }
}

export function searchPlan(
  query: string,
  opts?: { en?: string; ja?: string },
): { url: string; parse: (j: unknown) => Candidate[]; term: string }[] {
  const english = (opts?.en ?? '').trim()
  const japanese = (opts?.ja ?? '').trim()
  // `term` is kept so the finished picture can say which words actually found
  // it: a step that quietly drops half the query is the difference between
  const plan: { url: string; parse: (j: unknown) => Candidate[]; term: string }[] = []
  if (english) {
    plan.push({ url: openverseUrl(english), parse: parseOpenverse, term: english })
    plan.push({ url: commonsUrl(english), parse: parseCommons, term: english })
  }
  if (japanese && japanese.toLowerCase() !== english.toLowerCase()) {
    plan.push({ url: commonsUrl(japanese), parse: parseCommons, term: japanese })
    plan.push({ url: openverseUrl(japanese), parse: parseOpenverse, term: japanese })
  }
  if (!plan.length) {
    plan.push({ url: commonsUrl(query), parse: parseCommons, term: query })
    plan.push({ url: openverseUrl(query), parse: parseOpenverse, term: query })
  }
  return plan
}

const MIN_RELEVANCE = 0.5

export const webSearch: BrowseProvider = {
  name: 'web-search',

  /** No CLI, no key: searching is always available. */
  available(): Promise<boolean> {
    return Promise.resolve(true)
  },

  async fetchImage(
    query: string,
    outFile: string,
    opts?: { en?: string; ja?: string; format?: Format; theme?: string },
  ): Promise<{ credit: string; pick?: ImagePick }> {
    // A query that names a page is a request for *that* page's picture; only
    // then is a real browser worth starting.
    if (/https?:\/\//i.test(query) && (await agentBrowser.available())) {
      return agentBrowser.fetchImage(query, outFile)
    }

    const short = Boolean((opts?.en ?? '').trim() || (opts?.ja ?? '').trim())
    const tokens = short ? queryTokens(opts?.en, opts?.ja) : queryTokens(query)
    const context = [opts?.theme, query].filter(Boolean).join(' ')
    const tried = new Set<string>()
    let attempts = 0
    let best: { match: number; title: string; amongst: number } | undefined
    for (const [index, step] of searchPlan(query, opts).entries()) {
      const ranked = await search(step.url, step.parse, tokens, opts?.format)
      const floor = short ? queryTokens(step.term) : []
      const mustAll = short && /^[\x20-\x7e]+$/.test(step.term) && /[a-z]/i.test(step.term)
      for (const candidate of ranked) {
        if (tried.has(candidate.fileUrl)) continue
        tried.add(candidate.fileUrl)
        const hay = (candidate.searchText || candidate.title).toLowerCase()
        const match = relevance(hay, floor)
        const off = offThemeWord(hay, context)
        if (off) {
          best ??= { match: 0, title: `${candidate.title} (unrelated terms: ${off})`, amongst: ranked.length }
          continue
        }
        if (mustAll && !titleCovers(hay, floor)) {
          if (!best || match > best.match) best = { match, title: candidate.title, amongst: ranked.length }
          continue
        }
        if (floor.length && match < MIN_RELEVANCE) {
          if (!best || match > best.match) best = { match, title: candidate.title, amongst: ranked.length }
          continue
        }
        try {
          await download(candidate.fileUrl, outFile)
          return {
            credit: creditOf(candidate),
            pick: {
              searched: step.term,
              step: index + 1,
              rank: candidate.rank,
              score: Number(score(candidate, tokens, opts?.format).toFixed(3)),
              amongst: ranked.length,
              from: candidate.source,
              title: candidate.title,
            },
          }
        } catch {
          if (++attempts >= MAX_DOWNLOADS) throw NO_RESULT()
        }
      }
    }
    if (best) {
      throw new AppError(
        'weak_match',
        `Match score ${best.match.toFixed(3)} (${best.amongst} results. Best match “${best.title}”)`,
        404,
      )
    }
    throw NO_RESULT()
  },
}
