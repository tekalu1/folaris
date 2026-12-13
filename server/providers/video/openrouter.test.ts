import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getVideo, videoBlock } from './index'
import {
  type VideoModel,
  generateVideo,
  openrouterVideo,
  pickDuration,
  pickResolution,
  planRequest,
  pricePerSecondUsd,
  resetVideoCatalogue,
} from './openrouter'

/** Entries as `GET /videos/models` returns them (trimmed to what is read). */
const LITE: VideoModel = {
  id: 'google/veo-3.1-lite',
  supported_resolutions: ['720p', '1080p'],
  supported_aspect_ratios: ['16:9', '9:16'],
  supported_durations: [8, 4, 6],
  supported_frame_images: ['first_frame', 'last_frame'],
  generate_audio: true,
  pricing_skus: { duration_seconds_without_audio_720p: '0.03', duration_seconds_with_audio_720p: '0.05' },
}
const WIDE_ONLY: VideoModel = {
  id: 'vendor/wide',
  supported_resolutions: ['480p'],
  supported_aspect_ratios: ['16:9', '1:1'],
  supported_durations: null,
  supported_frame_images: null,
  generate_audio: false,
  pricing_skus: { cents_per_second_output: '12' },
}
const UPSCALER: VideoModel = { id: 'vendor/upscale', supported_aspect_ratios: null, supported_durations: null }
const CATALOGUE = [LITE, WIDE_ONLY, UPSCALER]

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

type Call = { url: string; method: string; headers: Record<string, string>; body?: Record<string, unknown> }

/** A fake OpenRouter: the model list, a job that follows `states`, and a file to download. */
function fakeApi(states: JobState[], opts: { submit?: Response } = {}) {
  const calls: Call[] = []
  let polls = 0
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}))
    calls.push({ url, method: init?.method ?? 'GET', headers, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.endsWith('/videos/models')) return json({ data: CATALOGUE })
    if (url.endsWith('/videos') && init?.method === 'POST') return opts.submit ?? json({ id: 'job-1', polling_url: 'https://evil.example/x', status: 'pending' }, 202)
    if (/\/videos\/[^/]+$/.test(url)) {
      const state = states[Math.min(polls++, states.length - 1)]
      return typeof state === 'function' ? state() : json(state)
    }
    if (url.includes('/content')) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })
    if (url.startsWith('https://cdn.example.com/')) return new Response(new Uint8Array([9]), { status: 200 })
    throw new Error(`unexpected ${url}`)
  })
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls, polls: () => polls }
}
/** A plain object is a 200 answer; a function makes a fresh Response each time it is asked. */
type JobState = (() => Response) | Record<string, unknown>

const DONE = {
  id: 'job-1', status: 'completed', usage: { cost: 0.12, is_byok: false },
  unsigned_urls: ['https://openrouter.ai/api/v1/videos/job-1/content?index=0'],
}

let tmp: string
const sleep = async () => {}
const copy = async (from: string, to: string) => fs.copyFile(from, to)

beforeEach(async () => {
  resetVideoCatalogue()
  process.env.OPENROUTER_API_KEY = 'test-key'
  delete process.env.OPENROUTER_VIDEO_MODEL
  delete process.env.OPENROUTER_VIDEO_RESOLUTION
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'or-video-'))
})

afterEach(async () => {
  vi.restoreAllMocks()
  delete process.env.OPENROUTER_API_KEY
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('getVideo', () => {
  const keys = ['VIDEO_PROVIDER', 'OPENROUTER_API_KEY', 'OPENROUTER_VIDEO_MODEL']
  beforeEach(() => keys.forEach((k) => delete process.env[k]))
  afterEach(() => keys.forEach((k) => delete process.env[k]))

  it('never falls back to the mock: nothing set means a clip cannot be made', async () => {
    expect(getVideo().name).toBe('openrouter')
    expect(videoBlock()).toBe('no_model')
    expect(await getVideo().options()).toMatchObject({ provider: 'openrouter', unavailable: 'no_model' })
  })
  it('is blocked with a key but no model: a key alone must not start paying for video', async () => {
    process.env.OPENROUTER_API_KEY = 'k'
    expect(getVideo().name).toBe('openrouter')
    expect(videoBlock()).toBe('no_model')
  })
  it('is blocked with a model but no key, and the form says which model', async () => {
    process.env.OPENROUTER_VIDEO_MODEL = 'google/veo-3.1-lite'
    expect(videoBlock()).toBe('no_key')
    expect(await getVideo().options()).toMatchObject({ provider: 'openrouter', model: 'google/veo-3.1-lite', unavailable: 'no_key' })
  })
  it('is open only when both are there', () => {
    process.env.OPENROUTER_API_KEY = 'k'
    process.env.OPENROUTER_VIDEO_MODEL = 'google/veo-3.1-lite'
    expect(getVideo().name).toBe('openrouter')
    expect(videoBlock()).toBeUndefined()
  })
  it('uses the mock only when VIDEO_PROVIDER=mock says so, whatever else is set', async () => {
    process.env.VIDEO_PROVIDER = 'mock'
    expect(getVideo().name).toBe('mock')
    expect(videoBlock()).toBeUndefined()
    expect((await getVideo().options()).unavailable).toBeUndefined()
  })
})

describe('choosing what to ask for', () => {
  it('takes the smallest resolution that is at least 720p, else the largest below', () => {
    expect(pickResolution(['480p', '720p', '1080p'], '720p')).toBe('720p')
    expect(pickResolution(['1080p', '4K'], '720p')).toBe('1080p')
    expect(pickResolution(['360p', '480p'], '720p')).toBe('480p')
    expect(pickResolution(['1024p'], '720p')).toBeUndefined()
    expect(pickResolution(null, '720p')).toBeUndefined()
  })

  it('takes the shortest length that is at least what was asked, else the longest', () => {
    expect(pickDuration([8, 4, 6], 5)).toBe(6)
    expect(pickDuration([4, 6, 8], 20)).toBe(8)
    expect(pickDuration(null, 7.4)).toBe(7)
    expect(pickDuration(null, 99)).toBe(30)
    expect(pickDuration([], 0)).toBe(1)
  })

  it('reads a per-second price under whatever name the list uses, and gives up on token prices', () => {
    expect(pricePerSecondUsd(LITE, { resolution: '720p', image: false })).toBe(0.03)
    expect(pricePerSecondUsd(WIDE_ONLY, { resolution: '480p', image: false })).toBe(0.12)
    expect(pricePerSecondUsd({ id: 'x', pricing_skus: { video_tokens: '0.000007' } }, { resolution: '720p', image: false })).toBeUndefined()
    expect(pricePerSecondUsd({ id: 'x', pricing_skus: { cents_per_video_output_second_720p: '7' } }, { resolution: '720p', image: false })).toBe(0.07)
    expect(pricePerSecondUsd(null, { image: false })).toBeUndefined()
  })

  it('sends 9:16, a listed length and size, and switches the model’s sound off', () => {
    const plan = planRequest(LITE.id, { prompt: 'Morning sea', durationSec: 5 }, LITE)
    expect(plan.body).toEqual({
      model: LITE.id, prompt: 'Morning sea', aspect_ratio: '9:16', duration: 6, resolution: '720p', generate_audio: false,
    })
    expect(plan.pricePerSecondUsd).toBe(0.03)
  })

  it('does not send what the model does not list', () => {
    const plan = planRequest(WIDE_ONLY.id, { prompt: 'x', durationSec: 5 }, WIDE_ONLY)
    // no 9:16: the nearest portrait shape it has, to be cropped afterwards
    expect(plan.aspectRatio).toBe('1:1')
    expect(plan.body).toEqual({ model: WIDE_ONLY.id, prompt: 'x', aspect_ratio: '1:1', duration: 5, resolution: '480p' })
  })

  it('sends only the minimum when the model list could not be read', () => {
    expect(planRequest('any/model', { prompt: 'x', durationSec: 5 }, null).body).toEqual({
      model: 'any/model', prompt: 'x', aspect_ratio: '9:16', duration: 5,
    })
  })

  it('refuses a model that takes a video in, not words', () => {
    expect(() => planRequest(UPSCALER.id, { prompt: 'x', durationSec: 5 }, UPSCALER)).toThrow(/cannot generate video/)
  })

  it('sends the picture as the first frame, or says the model cannot', () => {
    const plan = planRequest(LITE.id, { prompt: 'x', durationSec: 4 }, LITE, 'https://example.com/a.jpg')
    expect(plan.body.frame_images).toEqual([
      { type: 'image_url', image_url: { url: 'https://example.com/a.jpg' }, frame_type: 'first_frame' },
    ])
    expect(() => planRequest(WIDE_ONLY.id, { prompt: 'x', durationSec: 4 }, WIDE_ONLY, 'https://example.com/a.jpg')).toThrow(/cannot use images/)
  })

  it('honours OPENROUTER_VIDEO_RESOLUTION', () => {
    expect(planRequest(LITE.id, { prompt: 'x', durationSec: 4 }, LITE, undefined, { OPENROUTER_VIDEO_RESOLUTION: '1080p' }).body.resolution).toBe('1080p')
  })
})

describe('generateVideo', () => {
  const out = () => path.join(tmp, 'clips', 'a.mp4')
  const base = { model: LITE.id, sleep, conform: copy, pollMs: 1 }

  it('submits, follows the job to the end, downloads it and reports what it cost', async () => {
    const api = fakeApi([{ id: 'job-1', status: 'pending' }, { id: 'job-1', status: 'in_progress' }, DONE])
    const phases: string[] = []
    const result = await generateVideo({ prompt: 'Morning sea', durationSec: 5 }, out(), { onProgress: (p) => phases.push(p.phase) }, { ...base, fetchImpl: api.fetchImpl })

    expect(result).toMatchObject({ model: LITE.id, costUsd: 0.12, durationSec: 6, providerJobId: 'job-1' })
    expect((await fs.readFile(out())).length).toBe(4)
    expect(phases).toEqual(['submitting', 'generating', 'downloading', 'finishing'])

    const submit = api.calls.find((c) => c.method === 'POST')!
    expect(submit.headers.Authorization).toBe('Bearer test-key')
    expect(submit.body).toMatchObject({ model: LITE.id, prompt: 'Morning sea', aspect_ratio: '9:16', duration: 6 })
    // polled at OpenRouter's address built from the id — not at the polling_url the answer named
    expect(api.calls.filter((c) => /\/videos\/job-1$/.test(c.url)).every((c) => c.url.startsWith('https://openrouter.ai/'))).toBe(true)
    expect(api.calls.some((c) => c.url.includes('evil.example'))).toBe(false)
    // the file came with the key, from OpenRouter's own address
    expect(api.calls.find((c) => c.url.includes('/content'))!.headers.Authorization).toBe('Bearer test-key')
  })

  it('never sends the key to a file hosted somewhere else', async () => {
    const api = fakeApi([{ ...DONE, unsigned_urls: ['https://cdn.example.com/x.mp4'] }])
    await generateVideo({ prompt: 'x', durationSec: 4 }, out(), {}, { ...base, fetchImpl: api.fetchImpl })
    expect((await fs.readFile(out())).length).toBe(1)
    expect(api.calls.find((c) => c.url.startsWith('https://cdn.example.com/'))!.headers.Authorization).toBeUndefined()
  })

  it('inlines a project picture as a small JPEG data URL for the first frame', async () => {
    const api = fakeApi([DONE])
    const picture = path.join(tmp, 'p.png')
    await fs.writeFile(picture, 'png-bytes')
    const shrink = async (_from: string, to: string) => fs.writeFile(to, 'jpeg-bytes')
    await generateVideo({ prompt: 'x', durationSec: 4, image: { file: picture } }, out(), {}, { ...base, fetchImpl: api.fetchImpl, shrink })
    const frames = api.calls.find((c) => c.method === 'POST')!.body!.frame_images as { image_url: { url: string } }[]
    expect(frames[0].image_url.url).toBe(`data:image/jpeg;base64,${Buffer.from('jpeg-bytes').toString('base64')}`)
    await expect(fs.stat(`${picture}.frame.jpg`)).rejects.toThrow()
  })

  it('refuses an http picture URL before anything is sent', async () => {
    const api = fakeApi([DONE])
    await expect(generateVideo({ prompt: 'x', durationSec: 4, image: { url: 'http://example.com/a.jpg' } }, out(), {}, { ...base, fetchImpl: api.fetchImpl })).rejects.toMatchObject({ code: 'bad_url' })
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('refuses a model that is not on the list, before spending anything', async () => {
    const api = fakeApi([DONE])
    await expect(generateVideo({ prompt: 'x', durationSec: 4 }, out(), {}, { ...base, model: 'nobody/nothing', fetchImpl: api.fetchImpl })).rejects.toMatchObject({ code: 'video_model_unknown' })
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('has no default model: none named is an error, not a guess', async () => {
    const api = fakeApi([DONE])
    await expect(generateVideo({ prompt: 'x', durationSec: 4 }, out(), {}, { sleep, conform: copy, fetchImpl: api.fetchImpl })).rejects.toMatchObject({ code: 'no_video_model' })
  })

  it('reports why a job failed, and leaves nothing behind', async () => {
    const api = fakeApi([{ id: 'job-1', status: 'failed', error: 'Content policy violation' }])
    await expect(generateVideo({ prompt: 'x', durationSec: 4 }, out(), {}, { ...base, fetchImpl: api.fetchImpl })).rejects.toMatchObject({
      code: 'video_failed', userMessage: expect.stringContaining('Content policy violation'),
    })
    await expect(fs.stat(out())).rejects.toThrow()
  })

  it.each([
    ['cancelled', /cancelled/],
    ['expired', /timed out/],
  ])('says so when OpenRouter ends the job as %s', async (status, message) => {
    const api = fakeApi([{ id: 'job-1', status }])
    await expect(generateVideo({ prompt: 'x', durationSec: 4 }, out(), {}, { ...base, fetchImpl: api.fetchImpl })).rejects.toMatchObject({ userMessage: expect.stringMatching(message) })
  })

  it.each([
    [401, 'video_auth'],
    [402, 'video_quota'],
    [429, 'video_quota'],
    [413, 'video_too_large'],
    [400, 'video_rejected'],
    [500, 'video_failed'],
  ])('maps a %s on submit to %s — and submits only once', async (status, code) => {
    const api = fakeApi([DONE], { submit: json({ error: { message: 'no' } }, status) })
    await expect(generateVideo({ prompt: 'x', durationSec: 4 }, out(), {}, { ...base, fetchImpl: api.fetchImpl })).rejects.toMatchObject({ code })
    // a second POST could be a second paid clip
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(1)
  })

  it('does not submit twice when the network drops the answer', async () => {
    const api = fakeApi([DONE])
    const inner = api.fetchImpl
    let posts = 0
    api.fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') { posts++; throw new TypeError('fetch failed') }
      return inner(input, init)
    }) as typeof fetch
    await expect(generateVideo({ prompt: 'x', durationSec: 4 }, out(), {}, { ...base, fetchImpl: api.fetchImpl })).rejects.toMatchObject({ code: 'video_network' })
    expect(posts).toBe(1)
  })

  it('rides out a few failed polls, then says it can no longer tell', async () => {
    const unavailable = () => json({}, 503)
    const flaky = fakeApi([unavailable, unavailable, DONE])
    await generateVideo({ prompt: 'x', durationSec: 4 }, out(), {}, { ...base, fetchImpl: flaky.fetchImpl })
    expect((await fs.readFile(out())).length).toBe(4)

    const gone = fakeApi([unavailable])
    await expect(generateVideo({ prompt: 'x', durationSec: 4 }, out(), {}, { ...base, fetchImpl: gone.fetchImpl })).rejects.toMatchObject({
      code: 'video_poll_lost', userMessage: expect.stringContaining('job-1'),
    })
  })

  it('stops waiting at the deadline and names the job that may still be billed', async () => {
    const api = fakeApi([{ id: 'job-1', status: 'in_progress' }])
    await expect(generateVideo({ prompt: 'x', durationSec: 4 }, out(), {}, { ...base, fetchImpl: api.fetchImpl, timeoutMs: 0 })).rejects.toMatchObject({
      code: 'video_timeout', userMessage: expect.stringContaining('job-1'),
    })
  })

  it('stops when told to, with the job still running on their side', async () => {
    const api = fakeApi([{ id: 'job-1', status: 'in_progress' }])
    const abort = new AbortController()
    const seen: string[] = []
    const result = generateVideo({ prompt: 'x', durationSec: 4 }, out(), {
      signal: abort.signal,
      onProgress: (p) => { seen.push(p.phase); if (p.phase === 'generating') abort.abort() },
    }, { ...base, sleep: undefined, pollMs: 60_000, fetchImpl: api.fetchImpl })
    await expect(result).rejects.toBeDefined()
    expect(abort.signal.aborted).toBe(true)
    expect(api.polls()).toBeLessThanOrEqual(1)
  })

  it('picks a job up by its id after a restart, without submitting again', async () => {
    const api = fakeApi([DONE])
    const result = await generateVideo({ prompt: 'x', durationSec: 5 }, out(), { resumeJobId: 'job-1', model: LITE.id }, { sleep, conform: copy, pollMs: 1, fetchImpl: api.fetchImpl })
    expect(result).toMatchObject({ costUsd: 0.12, providerJobId: 'job-1' })
    expect(api.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('cuts a downloaded file that will not convert', async () => {
    const api = fakeApi([DONE])
    const conform = async () => { throw new Error('ffmpeg exited 1') }
    await expect(generateVideo({ prompt: 'x', durationSec: 4 }, out(), {}, { ...base, conform, fetchImpl: api.fetchImpl })).rejects.toMatchObject({ code: 'video_convert' })
    await expect(fs.stat(`${out()}.source`)).rejects.toThrow()
  })
})

describe('options', () => {
  it('lists what the form can offer, without spending anything', async () => {
    process.env.OPENROUTER_VIDEO_MODEL = LITE.id
    const api = fakeApi([DONE])
    vi.stubGlobal('fetch', api.fetchImpl)
    const options = await openrouterVideo.options()
    vi.unstubAllGlobals()
    expect(options).toEqual({ provider: 'openrouter', model: LITE.id, durations: [4, 6, 8], image: true, pricePerSecondUsd: 0.03, cropped: false })
    expect(api.calls.every((c) => c.method === 'GET')).toBe(true)
  })
})
