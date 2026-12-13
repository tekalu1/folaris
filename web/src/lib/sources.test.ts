import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaCandidate, MusicTrack, VideoClip, VideoJob } from '@shared/types'

const fake = vi.hoisted(() => ({
  searchMedia: vi.fn(),
  makeImage: vi.fn(),
  generateVideo: vi.fn(),
  generateMusic: vi.fn(),
  videoOptions: vi.fn(),
  musicOptions: vi.fn(),
  imageOptions: vi.fn(),
  followVideoJob: vi.fn(),
  uploadAttachment: vi.fn(),
}))

vi.mock('./api', () => ({
  api: {
    searchMedia: fake.searchMedia,
    makeImage: fake.makeImage,
    generateVideo: fake.generateVideo,
    generateMusic: fake.generateMusic,
    videoOptions: fake.videoOptions,
    musicOptions: fake.musicOptions,
    imageOptions: fake.imageOptions,
  },
  fileUrl: (id: string, rel: string) => `/files/${id}/${rel}`,
  thumbUrl: (id: string, rel: string, w: number) => `/files/${id}/${rel}?w=${w * 2}`,
  followVideoJob: fake.followVideoJob,
  uploadAttachment: fake.uploadAttachment,
}))

const { SourceRefusal, attachableIds, checkUpload, projectSources, refChoices, videoSeconds } = await import('./sources')

const P = 'p1'
const signal = new AbortController().signal

function candidate(over: Partial<MediaCandidate> = {}): MediaCandidate {
  return { id: 'c1', kind: 'image', title: 'Morning light', url: 'https://x.test/a.jpg', sourceUrl: 'https://x.test/a', license: 'CC0', unrestricted: true, ...over }
}

beforeEach(() => {
  for (const f of Object.values(fake)) f.mockReset()
})

describe("search and selection", () => {
  it("searches images", async () => {
    fake.searchMedia.mockResolvedValue([candidate({ previewUrl: 'https://x.test/a-s.jpg' })])
    const [item] = await projectSources(P).search('image', 'Morning light', signal)
    expect(fake.searchMedia).toHaveBeenCalledWith(P, 'image', 'Morning light')
    expect(item).toMatchObject({ key: 'find:c1', from: 'find', kind: 'image', name: 'Morning light', picture: 'https://x.test/a-s.jpg', ref: { type: 'candidate' } })
  })

  it("previews music", async () => {
    fake.searchMedia.mockResolvedValue([candidate({ id: 'm1', kind: 'music', title: 'Morning sound', previewUrl: 'https://x.test/m.mp3', durationSec: 48 })])
    const [item] = await projectSources(P).search('audio', 'Morning Soft', signal)
    expect(fake.searchMedia).toHaveBeenCalledWith(P, 'music', 'Morning Soft')
    expect(item).toMatchObject({ kind: 'audio', listen: 'https://x.test/m.mp3', durationSec: 48 })
    expect(item?.picture).toBeUndefined()
  })
})

describe("generation and reuse", () => {
  it("requests images", async () => {
    fake.makeImage.mockResolvedValue({ id: 'a1', name: 'Morning roof.png', kind: 'image', bytes: 10 })
    const item = await projectSources(P).make('image', 'Morning roof', signal)
    expect(fake.makeImage).toHaveBeenCalledWith(P, 'Morning roof')
    expect(item).toMatchObject({ key: 'make:a1', from: 'make', name: 'Morning roof', made: true, ref: { type: 'attachment', attachment: { id: 'a1' } } })
    expect(item.picture).toBe('/files/p1/attachments/a1?w=256')
  })

  it("passes image references", async () => {
    fake.makeImage.mockResolvedValue({ id: 'a2', name: 'Morning.png', kind: 'image', bytes: 10 })
    await projectSources(P).make('image', 'Morning roof', signal, ['r1', 'r2'])
    expect(fake.makeImage).toHaveBeenCalledWith(P, 'Morning roof', ['r1', 'r2'])
  })

  it("rounds video requests", async () => {
    const clip = { id: 'v1', prompt: 'Hill', file: 'assets/clips/v1.mp4', durationSec: 6 } as VideoClip
    fake.videoOptions.mockResolvedValue({ durations: [6, 10] })
    fake.generateVideo.mockResolvedValue({ id: 'j1', status: 'queued' })
    fake.followVideoJob.mockResolvedValue({ id: 'j1', status: 'done', clip } as VideoJob)
    const item = await projectSources(P).make('video', 'Hill', signal)
    expect(fake.generateVideo).toHaveBeenCalledWith(P, { prompt: 'Hill', durationSec: 6 })
    expect(fake.followVideoJob.mock.calls[0]?.[2]).toEqual({ signal })
    expect(item).toMatchObject({ key: 'make:v1', kind: 'video', video: '/files/p1/assets/clips/v1.mp4', durationSec: 6, ref: { type: 'clip', clip } })
  })

  it("reports video generation errors", async () => {
    fake.videoOptions.mockResolvedValue({})
    fake.generateVideo.mockResolvedValue({ id: 'j1', status: 'queued' })
    fake.followVideoJob.mockResolvedValue({ id: 'j1', status: 'failed', error: { message: 'Failed' } })
    await expect(projectSources(P).make('video', 'Hill', signal)).rejects.toThrow('Failed')
  })

  it("requests music", async () => {
    const track = { id: 't1', title: 'Piano and birds', file: 'assets/music/t1.mp3' } as MusicTrack
    fake.generateMusic.mockResolvedValue(track)
    const item = await projectSources(P).make('audio', 'Piano', signal)
    expect(fake.generateMusic).toHaveBeenCalledWith(P, { prompt: 'Piano' })
    expect(item).toMatchObject({ key: 'make:t1', kind: 'audio', name: 'Piano and birds', listen: '/files/p1/assets/music/t1.mp3', ref: { type: 'track', track } })
  })
})

describe("generation details", () => {
  it("shows dimensions and duration", async () => {
    fake.videoOptions.mockResolvedValue({ provider: 'fal', durations: [5, 10], pricePerSecondUsd: 0.05 })
    fake.musicOptions.mockResolvedValue({})
    const s = projectSources(P)
    expect(await s.makeInfo('image')).toEqual({ shape: '9:16' })
    expect(await s.makeInfo('video')).toEqual({ seconds: 5, shape: '9:16', blocked: false })
    expect(await s.makeInfo('audio')).toEqual({ model: undefined })
  })

  it("uses project format", async () => {
    fake.videoOptions.mockResolvedValue({ provider: 'fal', durations: [5], pricePerSecondUsd: 0.05 })
    const wide = projectSources(P, '16:9')
    expect(await wide.makeInfo('image')).toMatchObject({ shape: '16:9' })
    expect(await wide.makeInfo('video')).toMatchObject({ shape: '16:9' })
    expect(await projectSources(P, '4:5').makeInfo('image')).toMatchObject({ shape: '4:5' })
    expect(await projectSources(P, null).makeInfo('image')).toMatchObject({ shape: '9:16' })
  })

  it("indicates unavailable methods", async () => {
    fake.videoOptions.mockResolvedValue({ provider: 'mock', pricePerSecondUsd: 0.05, unavailable: 'no-key' })
    const info = await projectSources(P).makeInfo('video')
    expect(info).toMatchObject({ blocked: true })
    expect(info).not.toHaveProperty('costUsd')
  })

  it("groups pricing requests", async () => {
    fake.videoOptions.mockResolvedValue({ durations: [5] })
    fake.generateVideo.mockResolvedValue({ id: 'j1', status: 'queued' })
    fake.followVideoJob.mockResolvedValue({ status: 'done', clip: { id: 'v1', prompt: 'a', file: 'f.mp4' } })
    const s = projectSources(P)
    await s.makeInfo('video')
    await s.make('video', 'a', signal)
    expect(fake.videoOptions).toHaveBeenCalledTimes(1)
  })
})

describe("attachment uploads", () => {
  it("reports upload progress", async () => {
    fake.uploadAttachment.mockImplementation(async (_p: string, _f: File, on: (v: { offset: number; size: number }) => void) => {
      on({ offset: 5, size: 10 })
      return 'u1'
    })
    const shares: number[] = []
    const file = new File(['x'], 'my-morning.jpg', { type: 'image/jpeg' })
    const item = await projectSources(P).upload('image', file, (s) => shares.push(s))
    expect(fake.uploadAttachment.mock.calls[0]?.[1]).toBe(file)
    expect(shares).toEqual([0.5])
    expect(item).toMatchObject({ key: 'up:u1', from: 'up', name: 'my-morning', made: false, ref: { type: 'attachment', attachment: { id: 'u1', name: 'my-morning.jpg', kind: 'image', bytes: 1 } } })
  })

  it("rejects unsupported and oversized files", async () => {
    await expect(projectSources(P).upload('image', new File(['x'], 'a.gif'), () => undefined)).rejects.toBeInstanceOf(SourceRefusal)
    expect(fake.uploadAttachment).not.toHaveBeenCalled()
  })
})

describe("upload validation", () => {
  it("checks extension and size", () => {
    expect(() => checkUpload('image', { name: 'a.PNG', size: 1 })).not.toThrow()
    expect(() => checkUpload('video', { name: 'a.mov', size: 200 * 1024 * 1024 })).not.toThrow()
    try {
      checkUpload('audio', { name: 'a.ogg', size: 1 })
    } catch (err) {
      expect(err).toMatchObject({ reason: 'type' })
    }
    try {
      checkUpload('image', { name: 'a.jpg', size: 20 * 1024 * 1024 + 1 })
    } catch (err) {
      expect(err).toMatchObject({ reason: 'size' })
    }
    expect.assertions(4)
  })
})

describe("video duration rounding", () => {
  it("selects the shortest sufficient duration", () => {
    expect(videoSeconds({ durations: [10, 6] } as never)).toBe(6)
    expect(videoSeconds({ durations: [4] } as never, 8)).toBe(4)
    expect(videoSeconds(null)).toBe(5)
  })
})

describe("attached references", () => {
  const refs = [
    { id: 'r1', title: 'Morning photo', kind: 'image', file: 'assets/refs/r1.jpg' },
    { id: 'r2', title: 'Article', kind: 'url' },
  ] as never

  it("includes thumbnails", () => {
    const [a, b] = refChoices(P, refs)
    expect(a).toMatchObject({ id: 'r1', title: 'Morning photo', kind: 'image' })
    expect(a?.picture).toContain('assets/refs/r1.jpg')
    expect(b?.picture).toBeUndefined()
    expect(refChoices(P, undefined)).toEqual([])
  })

  it("filters unknown and duplicate IDs", () => {
    const choices = refChoices(P, refs)
    expect(attachableIds(['r2', 'zz', 'r2', 'r1'], choices)).toEqual(['r2', 'r1'])
    expect(attachableIds(undefined, choices)).toEqual([])
  })
})
