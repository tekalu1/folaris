import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import dns from 'node:dns/promises'
import { isIP } from 'node:net'
import type { Format, MediaCandidate } from '../../shared/types'
import { clipFilterArgs } from '../lib/clip'
import { AppError } from '../lib/errors'
import { ffmpegPath } from '../lib/ffmpeg'
import { mediaCommand } from '../lib/media-command'
import { sniffImageExt } from '../lib/sniff'
import { pageImages } from './page-images'
import { generateOpenRouterMusic, musicLabel } from './music/openrouter'
import { ensureDir } from '../lib/ensure-dir'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36'
function ffmpegBin(): string {
  return process.env.MEDIA_FFMPEG_BIN || ffmpegPath()
}

/** yt-dlp reads HTTPS clips directly. Without an explicit location it searches PATH. */
function downloaderFfmpegDir(): string | undefined {
  const explicit = process.env.YTDLP_FFMPEG_BIN?.trim() || process.env.MEDIA_FFMPEG_BIN?.trim()
  if (explicit) return path.dirname(explicit)
  return undefined
}
const cache = new Map<string, { item: MediaCandidate; projectId: string; expires: number }>()
export function rememberCandidate(projectId: string, raw: Omit<MediaCandidate, 'id'>): MediaCandidate {
  for (const [id, value] of cache) if (value.expires < Date.now()) cache.delete(id)
  if (cache.size > 1000) cache.delete(cache.keys().next().value!)
  const item = { ...raw, id: crypto.randomUUID() }
  cache.set(item.id, { item, projectId, expires: Date.now() + 3_600_000 })
  return item
}
export function candidateFor(projectId: string, id: string): MediaCandidate {
  const found = cache.get(id)
  if (!found || found.projectId !== projectId || found.expires < Date.now()) throw new AppError('expired_candidate', 'Candidate expired. Search again.')
  return found.item
}

function privateIp(ip: string): boolean {
  if (ip.includes(':')) return /^(::|fc|fd|fe[89ab])/i.test(ip) || ip.includes('.')
  const [a, b] = ip.split('.').map(Number)
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
}
export async function publicUrl(raw: string): Promise<URL> {
  let url: URL
  try { url = new URL(raw) } catch { throw new AppError('bad_url', 'Enter an image or page URL.') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (url.port && !['80', '443'].includes(url.port))) throw new AppError('bad_url', 'Use a public HTTP or HTTPS URL.')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const ips = isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true })
  if (!ips.length || ips.some(x => privateIp(x.address))) throw new AppError('bad_url', 'Local network URLs are unavailable.')
  return url
}
export async function download(url: string, limit: number, signal?: AbortSignal): Promise<Buffer> {
  for (let i = 0; i < 6; i++) {
    await publicUrl(url)
    const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'manual', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(40_000)]) : AbortSignal.timeout(40_000) })
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { url = new URL(res.headers.get('location')!, url).href; await res.body?.cancel(); continue }
    if (!res.ok || !res.body) throw new AppError('media_fetch', 'Download failed. Choose another result.', 502)
    const chunks: Uint8Array[] = []; let size = 0
    for await (const chunk of res.body) { size += chunk.length; if (size > limit) { await res.body.cancel().catch(() => {}); throw new AppError('too_large', 'Media file too large.') }; chunks.push(chunk) }
    return Buffer.concat(chunks)
  }
  throw new AppError('media_redirect', 'Too many redirects.')
}
function decode(s: string): string { return s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') }
export function bingCandidates(html: string): Omit<MediaCandidate, 'id'>[] {
  const out: Omit<MediaCandidate, 'id'>[] = []
  for (const match of html.matchAll(/\bm="([^"]+)"/g)) {
    try {
      const m = JSON.parse(decode(match[1]))
      if (!/^https?:\/\//.test(m.murl) || out.some(x => x.url === m.murl)) continue
      out.push({ kind: 'image', title: m.t || m.desc || 'Web image', url: m.murl, sourceUrl: m.purl || m.murl, previewUrl: m.turl || m.murl, license: 'Unverified', unrestricted: true })
    } catch { /* unrelated HTML attribute */ }
  }
  return out.slice(0, 8)
}
async function youtubeCandidates(query: string, kind: 'video' | 'music', signal?: AbortSignal): Promise<Omit<MediaCandidate, 'id'>[]> {
  const raw = await mediaCommand('yt-dlp', ['--ignore-config', '--js-runtimes', 'node', '--flat-playlist', '--dump-single-json', '--no-warnings', '--', `ytsearch10:${query}`], signal, 60_000)
  const list = JSON.parse(raw).entries ?? []
  return list.filter((x: { id?: string }) => /^[\w-]{11}$/.test(x.id ?? '')).map((x: {id: string; title: string; duration?: number}) => ({ kind, title: x.title, url: `https://www.youtube.com/watch?v=${x.id}`, sourceUrl: `https://www.youtube.com/watch?v=${x.id}`, previewUrl: kind === 'video' ? `https://i.ytimg.com/vi/${x.id}/hqdefault.jpg` : undefined, durationSec: x.duration, license: 'Unverified', unrestricted: true }))
}
export async function searchMedia(projectId: string, query: string, kind: MediaCandidate['kind'], signal?: AbortSignal): Promise<MediaCandidate[]> {
  if (!query.trim()) throw new AppError('empty_query', 'Enter search terms.')
  let items: Omit<MediaCandidate, 'id'>[] = []
  query = query.trim()
  if (/^https?:\/\//.test(query)) {
    await publicUrl(query)
    if (kind === 'image') {
      const bytes = await download(query, 20_000_000, signal)
      if (sniffImageExt(bytes)) items = [{kind, title:'Selected image', url:query, sourceUrl:query, previewUrl:query, license:'Provided URL', unrestricted:true}]
      else items = pageImages(bytes.toString('utf8'), query)
      if (!items.length) throw new AppError('no_page_images', 'No photos found. Try a direct image URL.')
    } else items = [{ kind, title: 'Media from URL', url: query, sourceUrl: query, license: 'Unverified', unrestricted: true }]
  } else if (kind === 'image') {
    items = bingCandidates((await download(`https://www.bing.com/images/search?q=${encodeURIComponent(query)}&form=HDRSC2&first=1`, 6_000_000, signal)).toString('utf8'))
  } else if (kind === 'video') items = await youtubeCandidates(query, kind, signal)
  else {
    const res = await fetch(`https://api.openverse.org/v1/audio/?q=${encodeURIComponent(query)}&page_size=8&license=cc0,pdm,by,by-sa`, { signal: AbortSignal.timeout(30_000) })
    if (res.ok) {
      const data = await res.json() as { results?: { title: string; url: string; foreign_landing_url: string; license: string; creator?: string; duration?: number }[] }
      items = (data.results ?? []).map(x => ({ kind, title: x.title, url: x.url, sourceUrl: x.foreign_landing_url || x.url, license: x.license, creator: x.creator, durationSec: x.duration ? x.duration / 1000 : undefined, previewUrl: x.url, unrestricted: !['cc0', 'pdm', 'by', 'by-sa'].includes(x.license) }))
    }
    items.push(...await youtubeCandidates(query, 'music', signal).catch(() => []))
    if (!res.ok && !items.length) throw new AppError('music_search', 'Music search busy. Try again shortly.', 502)
  }
  return items.map(item => rememberCandidate(projectId, item))
}
export async function importCandidate(item: MediaCandidate, out: string, durationSec: number, startSec = 0, signal?: AbortSignal, format?: Format): Promise<string> {
  await ensureDir(path.dirname(out))
  if (item.kind === 'image') {
    const bytes = await download(item.url, 20_000_000, signal)
    const ext = sniffImageExt(bytes)
    if (!ext) throw new AppError('bad_image', 'Unsupported image file.')
    const file = out + ext; await fs.writeFile(file, bytes); return file
  }
  const temp = out + '.source'
  try {
    const url = await publicUrl(item.url)
    const useDownloader = /^(www\.)?(youtube\.com|youtu\.be)$/.test(url.hostname) || (item.kind === 'video' && !/\.(mp4|webm|mov|m4v)(?:[?#]|$)/i.test(url.href))
    if (useDownloader) {
      const dir = downloaderFfmpegDir()
      const tools = dir ? ['--ffmpeg-location', dir] : []
      await mediaCommand('yt-dlp', ['--ignore-config', '--js-runtimes', 'node', '--no-playlist', '--no-warnings', ...tools, '--max-filesize', '100M', '-f', item.kind === 'music' ? 'bestaudio/best' : 'bv*[height<=1080]/b[height<=1080]/best', '--download-sections', `*${startSec}-${startSec + durationSec}`, '--force-keyframes-at-cuts', '-o', temp, '--', item.url], signal, 180_000)
    } else await fs.writeFile(temp, await download(item.url, 100_000_000, signal))
    const file = out + (item.kind === 'music' ? '.mp3' : '.mp4')
    await mediaCommand(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-y', ...(!useDownloader ? ['-ss', String(startSec)] : []), '-i', temp, '-t', String(durationSec), ...(item.kind === 'music' ? ['-vn', '-af', 'loudnorm=I=-17:TP=-1.5:LRA=11', '-c:a', 'libmp3lame', '-b:a', '192k'] : ['-an', ...clipFilterArgs(format), '-c:v', 'libx264', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']), file], signal)
    signal?.throwIfAborted()
    return file
  } finally { await fs.rm(temp, { force: true }).catch(() => {}) }
}
/** `costUsd`: what the song cost — OpenRouter's figure, else the listed price, else not known. */
export interface GeneratedMusic { model: string; credit: string; costUsd?: number }
export async function generateMusic(prompt: string, out: string): Promise<GeneratedMusic> {
  const { model, cost } = await generateOpenRouterMusic(prompt, out)
  return { model, credit: `${musicLabel(model)} · AI-generated`, ...(cost !== undefined ? { costUsd: cost } : {}) }
}
