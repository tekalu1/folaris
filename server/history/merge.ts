import { canonicalJson } from '../artifacts/store'

type Segments = string[]

export interface DiffEntry {
  segments: Segments
  from: unknown
  to: unknown
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function same(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b)
}

export function diffPathEntries(from: unknown, to: unknown, segments: Segments = [], out: DiffEntry[] = []): DiffEntry[] {
  if (same(from, to)) return out
  if (isPlainObject(from) && isPlainObject(to)) {
    const keys = new Set([...Object.keys(from), ...Object.keys(to)])
    for (const k of keys) diffPathEntries(from[k], to[k], [...segments, k], out)
    return out
  }
  if (Array.isArray(from) && Array.isArray(to)) {
    for (let i = 0; i < Math.max(from.length, to.length); i++) diffPathEntries(from[i], to[i], [...segments, `[${i}]`], out)
    return out
  }
  out.push({ segments, from, to })
  return out
}

function showPath(segments: Segments): string {
  return segments.reduce((text, segment) => (segment.startsWith('[') ? `${text}${segment}` : text ? `${text}.${segment}` : segment), '')
}

function overlaps(a: Segments, b: Segments): boolean {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false
  return true
}

function setPath(root: unknown, segments: Segments, value: unknown): unknown {
  if (segments.length === 0) return value
  const [head, ...rest] = segments
  if (head!.startsWith('[')) {
    const list = Array.isArray(root) ? [...root] : []
    const index = Number(head!.slice(1, -1))
    list[index] = setPath(list[index], rest, value)
    return list
  }
  const object: Record<string, unknown> = isPlainObject(root) ? { ...root } : {}
  if (rest.length === 0 && value === undefined) delete object[head!]
  else object[head!] = setPath(object[head!], rest, value)
  return object
}

export function threeWayMerge(current: unknown, base: unknown, target: unknown): { merged: unknown; kept: string[] } {
  const wanted = diffPathEntries(base, target)
  const later = diffPathEntries(base, current).map((entry) => entry.segments)
  let merged: unknown = current
  const kept: string[] = []
  for (const entry of wanted) {
    if (later.some((segments) => overlaps(segments, entry.segments))) {
      kept.push(showPath(entry.segments))
      continue
    }
    merged = setPath(merged, entry.segments, entry.to)
  }
  return { merged, kept }
}

