import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mediaCommand } from '../lib/media-command'
import { referenceMetadata, type ReferenceMetadata, type ReferenceStats } from './reference-metadata'

vi.mock('../lib/media-command', () => ({ mediaCommand: vi.fn() }))
const run = vi.mocked(mediaCommand)
const api = vi.fn<typeof fetch>()
const id = 'abcdefghijk'
const url = 'https://www.youtube.com/watch?v=' + id
const video = { id, availability: 'public', duration: 498, upload_date: '20260402' }
const publicResult: ReferenceMetadata = {
  availability: 'public', analysisUrl: url, videoId: id, durationSec: 498, publishedOn: '2026-04-02',
}
const row = (videoId: string, viewCount?: string) => ({
  id: videoId, status: { privacyStatus: 'public' },
  snippet: { channelId: 'channel', liveBroadcastContent: 'none' },
  statistics: { viewCount },
})
const items = (...entries: unknown[]) => Response.json({ items: entries })
const withStats = () => referenceMetadata(url, { includeStats: true })

beforeEach(() => {
  vi.stubGlobal('fetch', api)
  vi.stubEnv('YOUTUBE_API_KEY', 'test')
  run.mockResolvedValue(JSON.stringify(video))
})
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it.each([url, 'https://youtube.com/shorts/' + id + '?list=other', 'https://youtu.be/' + id])(
  'reads the duration and date of public videos %s', async input => {
    expect(await referenceMetadata(input)).toEqual(publicResult)
    const [command, args] = run.mock.calls[0]
    expect(command).toBe('yt-dlp')
    expect(args).toEqual(expect.arrayContaining(['--skip-download', '--no-playlist', '--ignore-config']))
    expect(args.at(-1)).toBe(url)
    expect(api).not.toHaveBeenCalled()
  },
)

it.each(['private', 'unlisted', 'subscriber_only', undefined])('withholds analytics URLs for visibility %s', async availability => {
  run.mockResolvedValue(JSON.stringify({ ...video, availability }))
  expect(await withStats()).toEqual({ availability: ['private', 'unlisted'].includes(availability ?? '') ? availability : 'unknown' })
  expect(api).not.toHaveBeenCalled()
})

it("handles invalid or inaccessible links", async () => {
  expect(await referenceMetadata('https://youtube.com.invalid/watch?v=' + id)).toEqual({ availability: 'unknown' })
  expect(run).not.toHaveBeenCalled()
  run.mockRejectedValueOnce(new Error())
  expect(await withStats()).toEqual({ availability: 'unknown' })
  for (const extra of [{ id: 'other' }, { duration: 0 }, { upload_date: '20260230' }, { is_live: true }]) {
    run.mockResolvedValue(JSON.stringify({ ...video, ...extra }))
    expect(await withStats()).toEqual({ availability: 'unknown' })
  }
  expect(api).not.toHaveBeenCalled()
})

it("handles unavailable metrics", async () => {
  vi.stubEnv('YOUTUBE_API_KEY', '')
  expect(await withStats()).toStrictEqual(publicResult)
  expect(api).not.toHaveBeenCalled()
  vi.stubEnv('YOUTUBE_API_KEY', 'test')
  api.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(items(row(id)))
  expect(await withStats()).toStrictEqual(publicResult)
  expect(await withStats()).toStrictEqual(publicResult)
})

function serve(rows: ReturnType<typeof row>[], threads: Response, statistics: Record<string, string>) {
  api.mockImplementation(async input => {
    const request = new URL(String(input))
    const params = request.searchParams
    switch (request.pathname.split('/').at(-1)) {
      case 'videos':
        if (params.get('id') === id) return items({ ...row(id), statistics })
        return items(...rows.filter(r => params.get('id')?.split(',').includes(r.id)).reverse())
      case 'channels':
        return items({ contentDetails: { relatedPlaylists: { uploads: 'uploads' } } })
      case 'playlistItems':
        return items(...rows.map(r => ({ contentDetails: { videoId: r.id } })))
      case 'commentThreads':
        return threads
      default: throw new Error()
    }
  })
}

it("handles partial channel statistics", async () => {
  serve([row('one', '0'), row(id, '42'), row('three')], new Response(null, { status: 403 }), { viewCount: '42' })
  const stats: ReferenceStats = {
    views: 42, recent: [{ videoId: 'one', views: 0 }, { videoId: id, views: 42 }, { videoId: 'three' }],
  }
  expect(await withStats()).toEqual({ ...publicResult, stats })
  expect(api.mock.calls.map(([input]) => new URL(String(input)).searchParams.get('playlistId'))).toContain('uploads')
})

it("compares recent uploads on the same channel", async () => {
  const rows = Array.from({ length: 22 }, (_, i) => row(String(i), String(i * 100)))
  const other = row('other', '4')
  other.snippet.channelId = 'other'
  const hidden = row('hidden', '4')
  hidden.status.privacyStatus = 'unlisted'
  const texts = ['\u9762\u767d\u3044', '😂', '\u7206\u7b11', '\u7b11\u3063\u305f', '\u53c2\u8003\u306b\u306a\u3063\u305f', '\u52c9\u5f37\u306b\u306a\u3063\u305f', 'helpful', '\u7d9a\u7de8\u5e0c\u671b', '\u7d9a\u304d\u304c\u898b\u305f\u3044', '\u540c\u611f', '\u5171\u611f']
  const threads = items(...texts.map(textDisplay => ({
    snippet: { topLevelComment: { snippet: { textDisplay, authorDisplayName: 'someone' } } },
  })))
  serve([other, hidden, ...rows], threads, { viewCount: '4000', likeCount: '120', commentCount: '11' })
  expect(await withStats()).toEqual({ ...publicResult, stats: {
    views: 4000, likes: 120, comments: 11,
    recent: rows.slice(0, 20).map((r, i) => ({ videoId: r.id, views: i * 100 })),
    reactions: [{ topic: 'Humor', count: 4 }, { topic: 'Clarity', count: 3 }, { topic: 'Sequel requests', count: 2 }],
  } })
})

it("tolerates missing lists and comments", async () => {
  api.mockResolvedValueOnce(items(row(id, '42'))).mockRejectedValue(new Error())
  expect(await withStats()).toEqual({ ...publicResult, stats: { views: 42 } })
})

it("paginates past upcoming streams", async () => {
  const upcoming = row('upcoming')
  upcoming.snippet.liveBroadcastContent = 'upcoming'
  api.mockResolvedValueOnce(items({ ...row(id, '23'), statistics: { viewCount: '23', commentCount: '0' } }))
    .mockResolvedValueOnce(items({ contentDetails: { relatedPlaylists: { uploads: 'uploads' } } }))
    .mockResolvedValueOnce(Response.json({ items: [{ contentDetails: { videoId: 'upcoming' } }], nextPageToken: 'next' }))
    .mockResolvedValueOnce(items(upcoming))
    .mockResolvedValueOnce(items({ contentDetails: { videoId: id } }))
    .mockResolvedValueOnce(items(row(id, '23')))
  expect(await withStats()).toMatchObject({ stats: { recent: [{ videoId: id, views: 23 }], comments: 0 } })
  expect(String(api.mock.calls[4][0])).toContain('pageToken=next')
})
