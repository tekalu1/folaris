import type { RefTag, Reference, ReferenceSite } from './types'

export const MAX_REFERENCES = 30

export const CODROPS_HUB = 'tympanus.net/codrops/hub'

const DESIGN_HOSTS = /(^|\.)(tympanus\.net|dribbble\.com|behance\.net|awwwards\.com)$/

function parse(url: string): URL | null {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null
  } catch {
    return null
  }
}

export function isReferenceUrl(url: string): boolean {
  return parse(url.trim()) !== null
}

export function referenceHost(url: string): string {
  const u = parse(url)
  if (!u) return url
  const host = u.hostname.replace(/^www\./, '')
  return host === 'tympanus.net' && u.pathname.startsWith('/codrops/hub') ? CODROPS_HUB : host
}

export function referenceSite(url: string): ReferenceSite {
  const u = parse(url)
  if (!u) return 'web'
  const host = u.hostname.replace(/^www\./, '')
  if (/(^|\.)youtube\.com$/.test(host) || host === 'youtu.be') return 'youtube'
  if (DESIGN_HOSTS.test(host)) return 'design'
  return 'web'
}

function youtubeId(url: string): string | null {
  const u = parse(url)
  if (!u || referenceSite(url) !== 'youtube') return null
  const id = u.hostname === 'youtu.be'
    ? u.pathname.slice(1).split('/')[0]
    : (u.searchParams.get('v') ?? /^\/(?:shorts|embed|live)\/([^/]+)/.exec(u.pathname)?.[1])
  return id && /^[\w-]{6,20}$/.test(id) ? id : null
}

export function youtubePreview(url: string): string | undefined {
  const id = youtubeId(url)
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : undefined
}

const OLD_TAG_WORDS: Record<string, string> = {
  quiet: 'Quiet',
  pop: 'Pop',
  retro: 'Retro',
  fantasy: 'Dreamy',
  minimal: 'Minimal',
  dark: 'Dark',
  explain: 'Explainer',
  story: 'Story',
  howto: 'How-to',
  compare: 'Comparison',
  rank: 'Ranking',
  vlog: 'Vlog',
}

export function normalizeTagName(raw: string): string | null {
  const name = raw.trim().replace(/^[#＃]+\s*/, '').replace(/\s+/g, ' ')
  return name ? name.slice(0, MAX_TAG_LENGTH) : null
}

export const MAX_TAG_LENGTH = 24

export const MAX_TAGS_PER_REFERENCE = 12

export function cleanTags(tags: readonly RefTag[]): RefTag[] {
  const seen = new Set<string>()
  const out: RefTag[] = []
  for (const t of tags) {
    const name = normalizeTagName(t.name)
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ name, by: t.by === 'ai' ? 'ai' : 'user' })
    if (out.length >= MAX_TAGS_PER_REFERENCE) break
  }
  return out
}

export function referenceTags(ref: Pick<Reference, 'tags' | 'tag'>): RefTag[] {
  if (ref.tags) return cleanTags(ref.tags)
  if (!ref.tag) return []
  const name = OLD_TAG_WORDS[ref.tag] ?? normalizeTagName(ref.tag)
  return name ? [{ name, by: 'ai' }] : []
}

export function allReferenceTags(refs: readonly Pick<Reference, 'tags' | 'tag'>[]): string[] {
  const seen = new Map<string, string>()
  for (const r of refs) {
    for (const t of referenceTags(r)) {
      const key = t.name.toLowerCase()
      if (!seen.has(key)) seen.set(key, t.name)
    }
  }
  return [...seen.values()]
}

export function referenceTitle(url: string): string {
  const site = referenceSite(url)
  if (site === 'youtube') return 'YouTube video'
  const host = referenceHost(url)
  if (site === 'design' && host === CODROPS_HUB) return 'Codrops hub'
  const u = parse(url)
  const last = u?.pathname.split('/').filter(Boolean).pop() ?? ''
  let name = last
  try {
    name = decodeURIComponent(last)
  } catch {
    name = last
  }
  return name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_]+/g, ' ').trim() || host
}


export const MAX_MEMO_LENGTH = 300

const MAX_NOTES = 8

export const MAX_ATTACH = 4

export function normalizeMemo(raw: string | undefined): string | null {
  const memo = (raw ?? '').replace(/\s+/g, ' ').trim()
  return memo ? memo.slice(0, MAX_MEMO_LENGTH) : null
}

export interface ReferenceNote {
  title: string
  memo?: string
  tags: string[]
}

export function referenceNotes(refs: readonly Reference[] | undefined, ids?: readonly string[]): ReferenceNote[] {
  const list = ids ? ids.flatMap((id) => refs?.find((r) => r.id === id) ?? []) : [...(refs ?? [])]
  const out: ReferenceNote[] = []
  for (const ref of list) {
    const title = ref.title.replace(/\s+/g, ' ').trim()
    const memo = normalizeMemo(ref.memo)
    const tags = referenceTags(ref).map((t) => t.name)
    if (!title && !memo && !tags.length) continue
    out.push({ title, ...(memo ? { memo } : {}), tags })
    if (out.length >= MAX_NOTES) break
  }
  return out
}

export function attachedNotes(refs: readonly Reference[] | undefined, refIds: readonly string[] | undefined): ReferenceNote[] {
  return refIds?.length ? referenceNotes(refs, refIds) : []
}

export function referenceNoteLines(notes: readonly ReferenceNote[]): string[] {
  return notes.map((n) => {
    const tags = n.tags.length ? ` (tags: ${n.tags.join('・')})` : ''
    return `- ${[`${n.title}${tags}`.trim(), n.memo].filter(Boolean).join(' ／ ')}`
  })
}

export function referencesKey(notes: readonly ReferenceNote[]): string {
  if (!notes.length) return ''
  let h = 0x811c9dc5
  for (const ch of referenceNoteLines(notes).join('\n')) {
    h ^= ch.codePointAt(0)!
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

export function cleanRefIds(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const ids = [...new Set(raw.filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.trim()))]
  return ids.length ? ids.slice(0, MAX_ATTACH) : undefined
}
