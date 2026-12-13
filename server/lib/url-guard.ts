import { lookup } from 'node:dns/promises'
import { isIPv4, isIPv6 } from 'node:net'
import { AppError } from './errors'


export type AddressLookup = (host: string) => Promise<string[]>

async function lookupAll(host: string): Promise<string[]> {
  const found = await lookup(host, { all: true })
  return found.map((a) => a.address)
}

function ipv4Private(address: string): boolean {
  const parts = address.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = parts
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
}

function ipv6Groups(address: string): number[] | undefined {
  const parse = (part: string): number[] | undefined => {
    const groups: number[] = []
    if (!part) return groups
    for (const piece of part.split(':')) {
      if (piece.includes('.')) {
        const v4 = piece.split('.').map(Number)
        if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return undefined
        groups.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3])
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(piece)) return undefined
        groups.push(Number.parseInt(piece, 16))
      }
    }
    return groups
  }
  const halves = address.split('::')
  if (halves.length > 2) return undefined
  if (halves.length === 2) {
    const head = parse(halves[0])
    const tail = parse(halves[1])
    if (!head || !tail) return undefined
    const zeros = 8 - head.length - tail.length
    if (zeros < 1) return undefined
    return [...head, ...new Array<number>(zeros).fill(0), ...tail]
  }
  const all = parse(address)
  return all?.length === 8 ? all : undefined
}

function ipv6Private(address: string): boolean {
  const g = ipv6Groups(address)
  if (!g) return true
  if (g.every((n) => n === 0)) return true
  if (g.slice(0, 7).every((n) => n === 0) && g[7] === 1) return true
  if (g.slice(0, 5).every((n) => n === 0)) {
    if (g[5] === 0xffff) return ipv4Private(`${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`)
    if (g[5] === 0 && (g[6] !== 0 || g[7] > 1)) return ipv4Private(`${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`)
  }
  if ((g[0] & 0xfc00) === 0xfc00) return true
  if ((g[0] & 0xffc0) === 0xfe80) return true
  if ((g[0] & 0xff00) === 0xff00) return true
  return false
}

function addressPrivate(address: string): boolean {
  if (isIPv4(address)) return ipv4Private(address)
  if (isIPv6(address)) return ipv6Private(address)
  return true
}

const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata.goog'])

const BAD_URL = 'bad_connection_url'

export function publicYoutubeUrl(url: string, videoId: string, visibility: string): string {
  const watch = 'https://www.youtube.com/watch?v=' + videoId
  if (visibility !== 'public' || typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId) ||
      (url !== watch && url !== 'https://www.youtube.com/shorts/' + videoId)) {
    throw new AppError('bad_reference_video', 'Enter a public YouTube video URL.', 400)
  }
  return watch
}

export async function assertModelUrl(raw: string, lookup: AddressLookup = lookupAll): Promise<string> {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new AppError(BAD_URL, 'Check the endpoint URL.', 400)
  }
  if (process.env.STUDIO_TEST_ALLOW_LOCAL_MODEL_URLS) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new AppError(BAD_URL, 'Check the endpoint URL.', 400)
    return url.origin + url.pathname.replace(/\/+$/, '')
  }
  if (url.protocol !== 'https:') throw new AppError(BAD_URL, 'Endpoint URL must start with https.', 400)
  if (url.username || url.password) throw new AppError(BAD_URL, 'Remove credentials from the URL.', 400)
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (METADATA_HOSTS.has(host)) {
    throw new AppError(BAD_URL, 'Use an external endpoint URL.', 400)
  }
  let addresses: string[]
  try {
    addresses = await lookup(host)
  } catch {
    return url.origin + url.pathname.replace(/\/+$/, '')
  }
  if (addresses.some(addressPrivate)) {
    throw new AppError(
      BAD_URL,
      `Use an external endpoint URL (“${host}” is a local or private address).`,
      400,
    )
  }
  return url.origin + url.pathname.replace(/\/+$/, '')
}
