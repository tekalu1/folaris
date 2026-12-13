import type { ReferenceMetadata, ReferenceStats } from '../../shared/types'
import { referenceSite } from '../../shared/references'
import { mediaCommand } from '../lib/media-command'

export type { ReferenceMetadata, ReferenceStats }

export function videoIdOf(raw: string) {
  if (referenceSite(raw) !== 'youtube') return
  const u = new URL(raw)
  if (u.username || u.password || u.port) return
  const id = u.hostname === 'youtu.be' ? u.pathname.slice(1)
    : u.pathname === '/watch' ? u.searchParams.get('v')
    : /^\/(?:shorts|embed|live)\/([\w-]+)\/?$/.exec(u.pathname)?.[1]
  return id && /^[\w-]{11}$/.test(id) ? id : undefined
}

export async function referenceMetadata(
  raw: string, { includeStats = false, signal }: { includeStats?: boolean; signal?: AbortSignal } = {},
): Promise<ReferenceMetadata> {
  const videoId = videoIdOf(raw)
  const unknown = { availability: 'unknown' } as const
  if (!videoId) return unknown
  const analysisUrl = 'https://www.youtube.com/watch?v=' + videoId
  try {
    const output = await mediaCommand('yt-dlp', [
      '--ignore-config', '--js-runtimes', 'node', '--no-playlist', '--skip-download',
      '--dump-single-json', '--no-warnings', '--', analysisUrl,
    ], signal, 60_000)
    const video = JSON.parse(output)
    if (video.id !== videoId) return unknown
    const { availability, duration, upload_date: date } = video
    if (availability === 'private' || availability === 'unlisted') return { availability }
    if (availability !== 'public' || !Number.isFinite(duration) || duration <= 0 ||
        video.is_live || video.live_status === 'is_upcoming' ||
        typeof date !== 'string' || !/^\d{8}$/.test(date)) return unknown
    const publishedOn = date.slice(0, 4) + '-' + date.slice(4, 6) + '-' + date.slice(6)
    if (new Date(publishedOn).toISOString().slice(0, 10) !== publishedOn) return unknown

    const result: ReferenceMetadata = { availability, videoId, analysisUrl, durationSec: duration, publishedOn }
    const key = process.env.YOUTUBE_API_KEY?.trim()
    if (includeStats && key) {
      const stats = await readStats(videoId, key, signal).catch(() => undefined)
      signal?.throwIfAborted()
      if (stats) result.stats = stats
    }
    return result
  } catch {
    signal?.throwIfAborted()
    return unknown
  }
}

function count(value?: string) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return
  const n = Number(value)
  return Number.isSafeInteger(n) ? n : undefined
}

type Video = {
  id: string
  status: { privacyStatus: string }
  snippet: { channelId: string; liveBroadcastContent: string }
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string }
}

async function readStats(videoId: string, key: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(15_000)
  const budget = signal ? AbortSignal.any([signal, timeout]) : timeout
  async function page<T>(resource: string, params: Record<string, string>): Promise<{ items: T[]; nextPageToken?: string }> {
    const url = new URL('https://www.googleapis.com/youtube/v3/' + resource)
    url.search = new URLSearchParams(params).toString()
    const res = await fetch(url, { headers: { 'X-Goog-Api-Key': key }, redirect: 'error', signal: budget })
    if (!res.ok) throw new Error('YouTube ' + resource)
    return res.json()
  }
  async function list<T>(resource: string, params: Record<string, string>) {
    return (await page<T>(resource, params)).items
  }
  const videos = (id: string) => list<Video>('videos', {
    id, part: 'snippet,status,statistics',
    fields: 'items(id,snippet(channelId,liveBroadcastContent),status/privacyStatus,statistics(viewCount,likeCount,commentCount))',
  })
  const target = (await videos(videoId)).find(v => v.id === videoId && v.status.privacyStatus === 'public')
  if (!target) return
  const views = count(target.statistics?.viewCount)
  const likes = count(target.statistics?.likeCount)
  const comments = count(target.statistics?.commentCount)
  if (views === undefined && likes === undefined && comments === undefined) return

  async function recentUploads(channelId: string) {
    const [channel] = await list<{ contentDetails: { relatedPlaylists: { uploads: string } } }>('channels', {
      id: channelId, part: 'contentDetails', fields: 'items/contentDetails/relatedPlaylists/uploads',
    })
    const recent: NonNullable<ReferenceStats['recent']> = []
    let token: string | undefined
    const seen = new Set<string>()
    do {
      const uploads = await page<{ contentDetails: { videoId: string } }>('playlistItems', {
        playlistId: channel.contentDetails.relatedPlaylists.uploads, part: 'contentDetails',
        fields: 'nextPageToken,items/contentDetails/videoId', maxResults: '50',
        ...(token ? { pageToken: token } : {}),
      })
      token = uploads.nextPageToken
      const ids = uploads.items.map(item => item.contentDetails.videoId).filter(id => !seen.has(id))
      if (!ids.length) break
      const rows = await videos(ids.join(','))
      for (const id of new Set(ids)) {
        seen.add(id)
        const v = rows.find(row => row.id === id)
        if (!v || v.status.privacyStatus !== 'public' || v.snippet.channelId !== channelId ||
            v.snippet.liveBroadcastContent !== 'none') continue
        recent.push({ videoId: id, views: count(v.statistics?.viewCount) })
        if (recent.length === 20) return recent
      }
    } while (token)
    return recent
  }

  async function reactions() {
    type Thread = { snippet: { topLevelComment: { snippet: { textDisplay: string } } } }
    const threads = await list<Thread>('commentThreads', {
      videoId, part: 'snippet', maxResults: '100', order: 'relevance', textFormat: 'plainText',
      fields: 'items/snippet/topLevelComment/snippet/textDisplay',
    })
    const texts = threads.map(t => t.snippet.topLevelComment.snippet.textDisplay)
    const topics: [string, RegExp][] = [
      ['Sequel requests', /\u7d9a\u304d\u304c\u898b\u305f\u3044|\u7d9a\u7de8|\u6b21\u56de\u3082|part 2/i],
      ['Clarity', /[\u5206\u308f]\u304b\u308a\u3084\u3059|\u52c9\u5f37\u306b\u306a|\u53c2\u8003\u306b\u306a|helpful/i],
      ['Humor', /\u7b11\u3063\u305f|\u7206\u7b11|\u304a\u3082\u3057\u308d|\u9762\u767d|😂|funny/i],
      ['Surprise', /\u3073\u3063\u304f\u308a|\u9a5a\u3044\u305f|\u77e5\u3089\u306a\u304b\u3063\u305f|surprised/i],
      ['Empathy', /\u5171\u611f|\u308f\u304b\u308b|\u5206\u304b\u308b|\u540c\u611f|relatable/i],
    ]
    return topics.map(([topic, pattern]) => ({ topic, count: texts.filter(text => pattern.test(text)).length }))
      .filter(item => item.count > 1).sort((a, b) => b.count - a.count).slice(0, 3)
  }

  const [recent, grouped] = await Promise.all([
    recentUploads(target.snippet?.channelId).catch(() => undefined),
    comments === 0 ? [] : reactions().catch(() => undefined),
  ])
  return { views, likes, comments, recent, reactions: grouped }
}
