import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ffmpegPath, runFfmpeg } from '../../lib/ffmpeg'
import { encodeWav, readWavInfo } from '../../lib/wav'
import { generateOpenRouterMusic, musicLabel } from './openrouter'

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-music-or-'))
afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

const canDecode = !!ffmpegPath()

async function tone(): Promise<Buffer> {
  const rate = 24000
  const samples = new Float32Array(rate)
  for (let i = 0; i < samples.length; i++) samples[i] = 0.2 * Math.sin((2 * Math.PI * 330 * i) / rate)
  return encodeWav(samples, rate)
}

async function mp3(): Promise<Buffer> {
  await fs.writeFile(path.join(dir, 'tone.wav'), await tone())
  await runFfmpeg(['-y', '-i', path.join(dir, 'tone.wav'), '-c:a', 'libmp3lame', '-b:a', '64k', path.join(dir, 'tone.mp3')])
  return fs.readFile(path.join(dir, 'tone.mp3'))
}

/** The stream OpenRouter sends: audio in `delta.audio.data`, then a closing chunk with the cost. */
function sse(audio: Buffer, pieces = 3, cost = 0.04): Response {
  const step = Math.ceil(audio.length / pieces)
  const events: unknown[] = []
  for (let i = 0; i < audio.length; i += step) {
    events.push({ choices: [{ delta: { audio: { data: audio.subarray(i, i + step).toString('base64') } } }] })
  }
  events.push({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { cost } })
  const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n'
  return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

describe('generateOpenRouterMusic', () => {
  beforeEach(() => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it.skipIf(!canDecode)('streams audio out of the chat endpoint and writes the pieces as one MP3', async () => {
    const audio = await mp3()
    let sent: { url: string; init: RequestInit } | undefined
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      sent = { url: String(url), init: init ?? {} }
      return sse(audio)
    }) as unknown as typeof fetch

    const out = path.join(dir, 'a', 'track.mp3')
    const result = await generateOpenRouterMusic('Quiet piano', out, { model: 'google/lyria-3-clip-preview', fetchImpl })

    expect(sent?.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    const body = JSON.parse(String(sent?.init.body))
    expect(body.model).toBe('google/lyria-3-clip-preview')
    expect(body.modalities).toEqual(['text', 'audio'])
    expect(body.stream).toBe(true)
    expect(body.messages[0].content).toContain('Quiet piano')
    expect(body.messages[0].content).toContain('no vocals')
    expect(result).toEqual({ model: 'google/lyria-3-clip-preview', cost: 0.04 })
    expect(await fs.readFile(out)).toEqual(audio)
  })

  it.skipIf(!canDecode)('converts a WAV answer to MP3 rather than saving it under an .mp3 name', async () => {
    const wav = await tone()
    const fetchImpl = vi.fn(async () => sse(wav)) as unknown as typeof fetch
    const out = path.join(dir, 'b', 'track.mp3')
    await generateOpenRouterMusic('x', out, { model: 'm/x', fetchImpl })
    const saved = await fs.readFile(out)
    expect(saved.toString('ascii', 0, 4)).not.toBe('RIFF')
    // ...and it decodes back to the second of tone that went in.
    const check = path.join(dir, 'b', 'check.wav')
    await runFfmpeg(['-y', '-i', out, check])
    expect(readWavInfo(await fs.readFile(check)).durationSec).toBeGreaterThan(0.9)
    expect(await fs.readdir(path.dirname(out))).not.toContain('track.mp3.source')
  })

  it.skipIf(!canDecode)('also reads a whole, non-streamed answer', async () => {
    const audio = await mp3()
    const json = { choices: [{ message: { audio: { data: audio.toString('base64') } } }], usage: { cost: 0.08 } }
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } }),
    ) as unknown as typeof fetch
    const out = path.join(dir, 'c', 'track.mp3')
    expect(await generateOpenRouterMusic('x', out, { model: 'm/x', fetchImpl })).toEqual({ model: 'm/x', cost: 0.08 })
    expect(await fs.readFile(out)).toEqual(audio)
  })

  it('fails plainly when the answer carries no audio', async () => {
    const text = `data: ${JSON.stringify({ choices: [{ delta: { content: 'lyrics only' } }] })}\n\ndata: [DONE]\n\n`
    const fetchImpl = vi.fn(async () => new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } })) as unknown as typeof fetch
    await expect(
      generateOpenRouterMusic('x', path.join(dir, 'd.mp3'), { model: 'm/x', fetchImpl }),
    ).rejects.toMatchObject({ code: 'music_generation' })
  })

  it('surfaces an error event from inside the stream', async () => {
    const text = `data: ${JSON.stringify({ error: { message: 'provider fell over' } })}\n\n`
    const fetchImpl = vi.fn(async () => new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } })) as unknown as typeof fetch
    await expect(
      generateOpenRouterMusic('x', path.join(dir, 'e.mp3'), { model: 'm/x', fetchImpl }),
    ).rejects.toMatchObject({ code: 'music_generation' })
  })

  it('names the balance and the key when those are the problem', async () => {
    const reply = (status: number) => vi.fn(async () => new Response('{}', { status })) as unknown as typeof fetch
    const run = (fetchImpl: typeof fetch) => generateOpenRouterMusic('x', path.join(dir, 'f.mp3'), { model: 'm/x', fetchImpl })
    await expect(run(reply(402))).rejects.toMatchObject({ code: 'music_quota' })
    await expect(run(reply(401))).rejects.toMatchObject({ code: 'music_auth' })
    await expect(run(reply(400))).rejects.toMatchObject({ code: 'music_generation' })
  })

  it('needs the OpenRouter key', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '')
    await expect(generateOpenRouterMusic('x', path.join(dir, 'g.mp3'), { model: 'm/x' })).rejects.toMatchObject({ code: 'no_music_key' })
  })
})

describe('how a track is named', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('labels a track by the model, without the note about its length', () => {
    expect(musicLabel('google/lyria-3-clip-preview')).toBe('Lyria 3 Clip')
    expect(musicLabel('vendor/other')).toBe('vendor/other')
  })
})
