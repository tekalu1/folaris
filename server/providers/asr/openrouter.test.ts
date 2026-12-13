import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAsr } from './index'
import { segmentsOf, transcribeWords } from './openrouter'

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-asr-or-'))
afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})
const wav = path.join(dir, 'a.wav')
await fs.writeFile(wav, Buffer.from('RIFF0000WAVE'))
const mp3 = path.join(dir, 'a.mp3')
await fs.writeFile(mp3, Buffer.from('ID3'))

describe('segmentsOf', () => {
  it('reads `word` or `text`, drops entries without both times, and strips special tokens', () => {
    expect(
      segmentsOf({
        words: [
          { word: 'Today', start: 0, end: 0.4 },
          { text: ' is ', start: 0.4, end: 0.6 },
          { word: '<|0.00|>', start: 0.6, end: 0.6 },
          { word: 'Broken', start: 1 },
        ],
      }),
    ).toEqual([
      { text: 'Today', start: 0, end: 0.4 },
      { text: ' is ', start: 0.4, end: 0.6 },
      { text: '', start: 0.6, end: 0.6 },
    ])
    expect(segmentsOf({})).toEqual([])
  })
})

describe('transcribeWords', () => {
  beforeEach(() => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('asks for word timings in Japanese and aligns them onto the narration, not onto what the model heard', async () => {
    let sent: { url: string; body: Record<string, unknown> } | undefined
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      sent = { url: String(url), body: JSON.parse(String(init?.body)) }
      return new Response(
        JSON.stringify({ text: 'Today is sunny', words: [{ word: 'Today is ', start: 0, end: 0.6 }, { word: 'sunny', start: 0.6, end: 1.4 }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as unknown as typeof fetch

    const words = await transcribeWords(wav, 'Today is sunny.', { fetchImpl })

    expect(sent?.url).toBe('https://openrouter.ai/api/v1/audio/transcriptions')
    expect(sent?.body).toMatchObject({
      model: 'openai/whisper-large-v3',
      language: 'ja',
      response_format: 'verbose_json',
      timestamp_granularities: ['word'],
      input_audio: { format: 'wav' },
    })
    expect(words.map((w) => w.text).join(' ')).toBe('Today is sunny.')
    expect(words[0].start).toBe(0)
    expect(words[words.length - 1].end).toBe(1.4)
  })

  it('tells the service the clip is MP3 when the file is one', async () => {
    let body: Record<string, unknown> = {}
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init?.body))
      return new Response(JSON.stringify({ words: [{ word: 'a', start: 0, end: 0.2 }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
    await transcribeWords(mp3, 'a', { fetchImpl })
    expect(body.input_audio).toEqual({ data: expect.any(String), format: 'mp3' })
  })

  it('fails with asr_failed on an error status, and with no_key without a key', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":"x"}', { status: 400 })) as unknown as typeof fetch
    await expect(transcribeWords(wav, 'a', { fetchImpl })).rejects.toMatchObject({ code: 'asr_failed' })
    vi.stubEnv('OPENROUTER_API_KEY', '')
    await expect(transcribeWords(wav, 'a', { fetchImpl })).rejects.toMatchObject({ code: 'no_key' })
  })
})

describe('transcribeWords without word timings', () => {
  beforeEach(() => vi.stubEnv('OPENROUTER_API_KEY', 'test-key'))
  afterEach(() => vi.unstubAllEnvs())

  it('fails with asr_failed on a 200 that carries no words, so the caller keeps the default caption split', async () => {
    const reply = (body: unknown) =>
      vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
    await expect(transcribeWords(wav, 'Today is , sunny.', { fetchImpl: reply({ text: 'Today is sunny' }) })).rejects.toMatchObject({ code: 'asr_failed' })
    await expect(transcribeWords(wav, 'Today is , sunny.', { fetchImpl: reply({ text: 'x', words: [] }) })).rejects.toMatchObject({ code: 'asr_failed' })
    // Entries without both times are dropped, which leaves nothing to align either.
    await expect(transcribeWords(wav, 'a', { fetchImpl: reply({ words: [{ word: 'a' }] }) })).rejects.toMatchObject({ code: 'asr_failed' })
  })
})

describe('getAsr', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('is OpenRouter when there is a key, and nothing otherwise', () => {
    vi.stubEnv('OPENROUTER_API_KEY', '')
    expect(getAsr()).toBeNull()
    vi.stubEnv('OPENROUTER_API_KEY', 'k')
    expect(getAsr()?.name).toBe('openrouter')
  })
})
