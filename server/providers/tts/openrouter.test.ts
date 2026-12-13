import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_FISH_VOICE_ID, DEFAULT_TTS_MODEL, DEFAULT_TTS_VOICE, isFishReferenceId } from '../../../shared/settings'
import { ffmpegPath, probeDurationSec, runFfmpeg } from '../../lib/ffmpeg'
import { encodeWav } from '../../lib/wav'
import { resetSettingsCatalogue } from '../openrouter-models'
import { audioFormat, chooseVoice, isEnglishVoice, isJapaneseVoice, pinSpeechVoice, synthesizeSpeech, timestampKind, voicesForJapanese } from './openrouter'
import { getTts } from './index'

const retryWaits = vi.hoisted(() => [] as number[])

// The no-2-s-then-4-s checks below are about whether a retry delay was asked for, not about how long
// the machine took to decode the audio. Record the delay and come back at once, so a loaded machine
// (or two test files side by side) cannot make a call that waited nothing look slow.
vi.mock('../../lib/activity', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/activity')>()
  return {
    ...actual,
    abortableDelay: (ms: number, signal?: AbortSignal | null) => {
      retryWaits.push(ms)
      return actual.abortableDelay(0, signal)
    },
  }
})

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-tts-or-'))
afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

/** A real one-second MP3 at 24 kHz, the way a speech model answers. */
async function mp3Bytes(seconds = 1): Promise<Buffer> {
  const rate = 24000
  const samples = new Float32Array(rate * seconds)
  for (let i = 0; i < samples.length; i++) samples[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / rate)
  const wav = path.join(dir, `src-${seconds}.wav`)
  const mp3 = path.join(dir, `src-${seconds}.mp3`)
  await fs.writeFile(wav, encodeWav(samples, rate))
  await runFfmpeg(['-y', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '64k', mp3])
  return fs.readFile(mp3)
}

function speech(bytes: Buffer, headers: Record<string, string> = {}): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { 'content-type': 'audio/mpeg', 'x-generation-id': 'gen-1', ...headers },
  })
}

const canDecode = !!ffmpegPath()

describe('voice choice', () => {
  it('knows which voice ids say they are Japanese', () => {
    expect(isJapaneseVoice('aura-2-ama-ja')).toBe(true)
    expect(isJapaneseVoice('jf_alpha')).toBe(true)
    expect(isJapaneseVoice('jm_kumo')).toBe(true)
    expect(isJapaneseVoice('aura-2-janus-en')).toBe(false)
    expect(isJapaneseVoice('gb_jane_neutral')).toBe(false)
    expect(isJapaneseVoice('Kore')).toBe(false)
  })

  it('lists only the Japanese voices when the model names any, else all of them', () => {
    expect(voicesForJapanese(['aura-2-janus-en', 'aura-2-ama-ja', 'aura-2-fujin-ja'])).toEqual(['aura-2-ama-ja', 'aura-2-fujin-ja'])
    expect(voicesForJapanese(['Kore', 'Puck'])).toEqual(['Kore', 'Puck'])
    expect(voicesForJapanese([])).toEqual([])
  })

  it('keeps an offered voice, and replaces one the model does not have', () => {
    const offered = ['aura-2-janus-en', 'aura-2-ama-ja']
    expect(chooseVoice('aura-2-janus-en', offered)).toBe('aura-2-janus-en')
    // a UUID voice id left in an old brief
    expect(chooseVoice('5c42302c-194b-4d0c-ba1a-8cb485c84ab9', offered)).toBe('aura-2-ama-ja')
    expect(chooseVoice(undefined, offered)).toBe('aura-2-ama-ja')
  })

  it('gives English narration an English voice, and Japanese narration a Japanese one', () => {
    const offered = ['aura-2-ama-ja', 'aura-2-thalia-en', 'aura-2-fujin-ja']
    expect(chooseVoice(undefined, offered, 'deepgram/aura-2', 'In May, the library stayed open.')).toBe('aura-2-thalia-en')
    expect(chooseVoice(undefined, offered, 'deepgram/aura-2', '\u9ce5\u523a\u3057\u306f\u65b0\u9bae\u3067\u3059。')).toBe('aura-2-ama-ja')
    expect(chooseVoice(undefined, ['jf_alpha', 'af_heart'], 'kokoro', 'Thirty days.')).toBe('af_heart')
    // a model with only Japanese-named voices and a multilingual one: the multilingual one
    expect(chooseVoice(undefined, ['aura-2-ama-ja', 'Kore'], 'm', 'Thirty days.')).toBe('Kore')
    // the voice a project saved is kept whatever the language
    expect(chooseVoice('aura-2-ama-ja', offered, 'deepgram/aura-2', 'Thirty days.')).toBe('aura-2-ama-ja')
    expect(isEnglishVoice('bm_george')).toBe(true)
    expect(isEnglishVoice('aura-2-ama-ja')).toBe(false)
  })

  it('reads English narration in the standard voice when the model offers it, and keeps a voice the project saved', () => {
    const offered = ['sarah', DEFAULT_TTS_VOICE, 'adam']
    expect(chooseVoice(undefined, offered, DEFAULT_TTS_MODEL, 'Water on the moon.')).toBe(DEFAULT_TTS_VOICE)
    expect(chooseVoice('sarah', offered, DEFAULT_TTS_MODEL, 'Water on the moon.')).toBe('sarah')
  })

  it('passes a saved voice through when the model lists none to check against, except a legacy UUID', () => {
    expect(chooseVoice('anything', [])).toBe('anything')
    expect(chooseVoice('5c42302c-194b-4d0c-ba1a-8cb485c84ab9', [])).toBeUndefined()
    expect(chooseVoice(undefined, [])).toBeUndefined()
  })

  describe('Fish Audio (always one fixed voice, never "let the model pick")', () => {
    const fish = 'fish-audio/s2.1-pro'
    const mine = '0123456789abcdef0123456789abcdef'
    afterEach(() => {
      delete process.env.OPENROUTER_TTS_VOICE
    })

    it('sends the standard voice when nothing usable is saved', () => {
      expect(chooseVoice(undefined, [], fish)).toBe(DEFAULT_FISH_VOICE_ID)
      // a voice id left in the brief by another model is not a Fish reference_id
      expect(chooseVoice('aura-2-ama-ja', [], fish)).toBe(DEFAULT_FISH_VOICE_ID)
      expect(chooseVoice('5c42302c-194b-4d0c-ba1a-8cb485c84ab9', [], fish)).toBe(DEFAULT_FISH_VOICE_ID)
      expect(isFishReferenceId(DEFAULT_FISH_VOICE_ID)).toBe(true)
    })

    it('keeps the voice a project saved, as long as it is a Fish reference_id', () => {
      expect(chooseVoice(mine, [], fish)).toBe(mine)
      expect(chooseVoice('anything', ['anything'], fish)).toBe('anything')
    })

    it('lets the operator change the standard voice without a deploy', () => {
      process.env.OPENROUTER_TTS_VOICE = ' fedcba9876543210fedcba9876543210 '
      expect(chooseVoice(undefined, [], fish)).toBe('fedcba9876543210fedcba9876543210')
      expect(chooseVoice(mine, [], fish)).toBe(mine)
    })
  })
})

describe('synthesizeSpeech', () => {
  beforeEach(() => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    resetSettingsCatalogue()
    retryWaits.length = 0
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it.skipIf(!canDecode)('asks for MP3 and writes a 48 kHz mono MP3 the rest of the app reads', async () => {
    const body = await mp3Bytes(1)
    let sent: { url: string; init: RequestInit } | undefined
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      sent = { url: String(url), init: init ?? {} }
      return speech(body)
    }) as unknown as typeof fetch

    const out = path.join(dir, 'a.mp3')
    const audio = await synthesizeSpeech(
      '\u3053\u3093\u306b\u3061\u306f。',
      { provider: 'openrouter', voiceId: 'aura-2-ama-ja', speed: 1 },
      out,
      { model: 'deepgram/aura-2', fetchImpl, voices: ['aura-2-ama-ja'], pricePerChar: 0.00003 },
    )

    expect(sent?.url).toBe('https://openrouter.ai/api/v1/audio/speech')
    expect((sent?.init.headers as Record<string, string>).Authorization).toBe('Bearer test-key')
    expect(JSON.parse(String(sent?.init.body))).toEqual({
      model: 'deepgram/aura-2',
      input: '\u3053\u3093\u306b\u3061\u306f。',
      voice: 'aura-2-ama-ja',
      response_format: 'mp3',
    })

    const seconds = await probeDurationSec(out)
    expect(seconds).toBeGreaterThan(0.9)
    expect(seconds).toBeLessThan(1.2)
    expect(audio.durationSec).toBeCloseTo(seconds, 2)
    expect(audio.provider).toBe('openrouter')
    expect(audio.hash).toHaveLength(16)
    // No timings come back; the ASR fills them in (tools/audio.ts).
    expect(audio.words).toBeUndefined()
    // The MP3 that was decoded does not stay behind.
    expect(await fs.readdir(dir)).not.toContain('a.mp3.source.mp3')
  })

  it.skipIf(!canDecode)('shortens the clip by the speed, without sending speed to the model', async () => {
    const body = await mp3Bytes(1)
    const bodies: Record<string, unknown>[] = []
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)))
      return speech(body)
    }) as unknown as typeof fetch
    const opts = { model: 'deepgram/aura-2', fetchImpl, voices: [] as string[] }

    const normal = await synthesizeSpeech('\u540c\u3058\u6587\u7ae0。', { provider: 'openrouter', speed: 1 }, path.join(dir, 'n.mp3'), opts)
    const fast = await synthesizeSpeech('\u540c\u3058\u6587\u7ae0。', { provider: 'openrouter', speed: 1.5 }, path.join(dir, 'f.mp3'), opts)

    expect(fast.durationSec).toBeLessThan(normal.durationSec * 0.75)
    expect(bodies[1]).not.toHaveProperty('speed')
    // no voice saved and none to choose from: none is sent
    expect(bodies[0]).not.toHaveProperty('voice')
  })

  it('knows which models can report their own timings, and which format each one takes', () => {
    expect(timestampKind('elevenlabs/eleven-flash-v2.5')).toBe('character')
    expect(timestampKind('fish-audio/s2.1-pro')).toBe('word')
    expect(timestampKind('deepgram/aura-2')).toBeUndefined()
    expect(audioFormat('google/gemini-3.8-flash-tts')).toBe('wav')
    expect(audioFormat('deepgram/aura-2')).toBe('mp3')
  })

  it.skipIf(!canDecode)('asks a timing-capable model for timings and returns them aligned onto the narration', async () => {
    const audio = (await mp3Bytes(1)).toString('base64')
    let body: Record<string, unknown> = {}
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init?.body))
      const characters = [...'\u3053\u3093\u306b\u3061\u306f。'].map((text, i) => ({ text, start: i * 0.15, end: (i + 1) * 0.15 }))
      return new Response(JSON.stringify({ audio, media_type: 'audio/mpeg', characters }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-generation-id': 'gen-2' },
      })
    }) as unknown as typeof fetch

    const out = await synthesizeSpeech('\u3053\u3093\u306b\u3061\u306f。', { provider: 'openrouter', speed: 1 }, path.join(dir, 't.mp3'), {
      model: 'elevenlabs/eleven-flash-v2.5',
      fetchImpl,
      voices: [],
    })

    expect(body.timestamp_granularities).toEqual(['character'])
    expect(out.words?.map((w) => w.text).join('')).toBe('\u3053\u3093\u306b\u3061\u306f。')
    expect(out.words?.[0].start).toBe(0)
    expect(out.durationSec).toBeGreaterThan(0.9)
  })

  it.skipIf(!canDecode)('speaks again without timings when the model refuses them', async () => {
    const mp3 = await mp3Bytes(1)
    const bodies: Record<string, unknown>[] = []
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body))
      bodies.push(sent)
      return sent.timestamp_granularities ? new Response('{"error":"unsupported"}', { status: 400 }) : speech(mp3)
    }) as unknown as typeof fetch

    const out = await synthesizeSpeech('a', { provider: 'openrouter' }, path.join(dir, 'r.mp3'), {
      model: 'fish-audio/s2.1-pro',
      fetchImpl,
      voices: [],
    })

    expect(bodies).toHaveLength(2)
    expect(bodies[1]).not.toHaveProperty('timestamp_granularities')
    expect(out.words).toBeUndefined()
  })

  it.skipIf(!canDecode)('asks Fish Audio for the same voice in every scene, with and without timings', async () => {
    const mp3 = await mp3Bytes(1)
    const bodies: Record<string, unknown>[] = []
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body))
      bodies.push(sent)
      return sent.timestamp_granularities ? new Response('{"error":"unsupported"}', { status: 400 }) : speech(mp3)
    }) as unknown as typeof fetch
    const opts = { model: 'fish-audio/s2.1-pro', fetchImpl, voices: [] as string[] }

    await synthesizeSpeech('\u4e00\u5834\u9762\u76ee。', { provider: 'openrouter' }, path.join(dir, 'fv1.mp3'), opts)
    await synthesizeSpeech('\u4e8c\u5834\u9762\u76ee。', { provider: 'openrouter', voiceId: undefined, speed: 1 }, path.join(dir, 'fv2.mp3'), opts)

    // two scenes, each asked with timings and then (refused) without: four requests, one voice
    expect(bodies).toHaveLength(4)
    expect(new Set(bodies.map((b) => b.voice))).toEqual(new Set([DEFAULT_FISH_VOICE_ID]))
  })

  it.skipIf(!canDecode)('does not retry the request with timings when it is refused with a 502', async () => {
    const mp3 = await mp3Bytes(1)
    const bodies: Record<string, unknown>[] = []
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body))
      bodies.push(sent)
      return sent.timestamp_granularities ? new Response('{"error":"bad gateway"}', { status: 502 }) : speech(mp3)
    }) as unknown as typeof fetch

    const out = await synthesizeSpeech('a', { provider: 'openrouter' }, path.join(dir, 'r502.mp3'), {
      model: 'elevenlabs/eleven-v3',
      fetchImpl,
      voices: [],
    })

    // One refused request with timings, one without — and no 2 s + 4 s of retry waits in between.
    expect(bodies).toHaveLength(2)
    expect(bodies[0]).toHaveProperty('timestamp_granularities')
    expect(bodies[1]).not.toHaveProperty('timestamp_granularities')
    expect(retryWaits).toEqual([])
    expect(out.words).toBeUndefined()
  })

  it.skipIf(!canDecode)('speaks again without timings, with the retries, when the first request fails on a 503 or a dropped connection', async () => {
    const mp3 = await mp3Bytes(1)
    for (const failure of ['503', 'throw'] as const) {
      const bodies: Record<string, unknown>[] = []
      const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const sent = JSON.parse(String(init?.body))
        bodies.push(sent)
        if (!sent.timestamp_granularities) return speech(mp3)
        if (failure === 'throw') throw new TypeError('fetch failed')
        return new Response('{"error":"unavailable"}', { status: 503 })
      }) as unknown as typeof fetch

      const out = await synthesizeSpeech('a', { provider: 'openrouter' }, path.join(dir, `f-${failure}.mp3`), {
        model: 'elevenlabs/eleven-v3',
        fetchImpl,
        voices: [],
      })

      expect(bodies).toHaveLength(2) // the timed request was not retried
      expect(bodies[1]).not.toHaveProperty('timestamp_granularities')
      // Nothing waited on a backoff before the plain request either.
      expect(retryWaits).toEqual([])
      expect(out.words).toBeUndefined()
    }
  })

  it('does not ask again without timings when the key is rejected', async () => {
    const bodies: Record<string, unknown>[] = []
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)))
      return new Response('{"error":"no"}', { status: 401 })
    }) as unknown as typeof fetch

    await expect(
      synthesizeSpeech('a', { provider: 'openrouter' }, path.join(dir, 'f-401.mp3'), {
        model: 'elevenlabs/eleven-v3',
        fetchImpl,
        voices: [],
      }),
    ).rejects.toMatchObject({ code: 'tts_auth' })
    expect(bodies).toHaveLength(1)
  })

  it('asks Google models for WAV, since they reject MP3', async () => {
    const bodies: Record<string, unknown>[] = []
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)))
      return new Response('{"error":"stop here"}', { status: 400 })
    }) as unknown as typeof fetch
    await synthesizeSpeech('a', { provider: 'openrouter' }, path.join(dir, 'g.mp3'), {
      model: 'google/gemini-3.8-flash-tts',
      fetchImpl,
      voices: [],
    }).catch(() => {})
    expect(bodies[0].response_format).toBe('wav')
    expect(bodies[0]).not.toHaveProperty('timestamp_granularities')
  })

  it('reports an exhausted balance and a rejected key in words a person can act on', async () => {
    const reply = (status: number) =>
      vi.fn(async () => new Response(JSON.stringify({ error: { code: status, message: 'x' } }), { status })) as unknown as typeof fetch
    const run = (fetchImpl: typeof fetch) =>
      synthesizeSpeech('a', { provider: 'openrouter' }, path.join(dir, 'e.mp3'), { model: 'm/x', fetchImpl, voices: [] })
    await expect(run(reply(402))).rejects.toMatchObject({ code: 'tts_quota' })
    await expect(run(reply(401))).rejects.toMatchObject({ code: 'tts_auth' })
    await expect(run(reply(400))).rejects.toMatchObject({ code: 'tts_failed' })
  })

  it('treats a JSON body on a 200 as a failed voice, not as audio', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ error: { message: 'voice not found' } }), { status: 200, headers: { 'content-type': 'application/json' } }),
    ) as unknown as typeof fetch
    await expect(
      synthesizeSpeech('a', { provider: 'openrouter' }, path.join(dir, 'j.mp3'), { model: 'm/x', fetchImpl, voices: [] }),
    ).rejects.toMatchObject({ code: 'tts_empty' })
  })

  it('refuses to start without a key', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '')
    await expect(
      synthesizeSpeech('a', { provider: 'openrouter' }, path.join(dir, 'k.mp3'), { model: 'm/x', voices: [] }),
    ).rejects.toMatchObject({ code: 'no_key' })
  })

  it.skipIf(!canDecode)('speaks with the model a work was pinned to, not the one the settings name now', async () => {
    vi.stubEnv('OPENROUTER_TTS_MODEL', 'other/tts')
    const mp3 = await mp3Bytes(1)
    const bodies: Record<string, unknown>[] = []
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body))
      bodies.push(sent)
      return sent.timestamp_granularities ? new Response('{"error":"unsupported"}', { status: 400 }) : speech(mp3)
    }) as unknown as typeof fetch

    await synthesizeSpeech('One line.', { provider: 'openrouter', model: DEFAULT_TTS_MODEL, voiceId: DEFAULT_TTS_VOICE }, path.join(dir, 'pin.mp3'), {
      fetchImpl,
      voices: [DEFAULT_TTS_VOICE],
    })

    expect(bodies.length).toBeGreaterThan(0)
    expect(new Set(bodies.map((b) => b.model))).toEqual(new Set([DEFAULT_TTS_MODEL]))
    expect(new Set(bodies.map((b) => b.voice))).toEqual(new Set([DEFAULT_TTS_VOICE]))
  })
})

describe('pinSpeechVoice', () => {
  const catalogue = vi.fn(async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: DEFAULT_TTS_MODEL, supported_voices: ['sarah', DEFAULT_TTS_VOICE], pricing: { prompt: '0.00004', completion: '0' } },
          { id: 'other/tts', supported_voices: ['nova'], pricing: { prompt: '0.00001', completion: '0' } },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  ) as unknown as typeof fetch

  beforeEach(() => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    vi.stubEnv('OPENROUTER_TTS_MODEL', '')
    vi.stubEnv('OPENROUTER_TTS_VOICE', '')
    resetSettingsCatalogue()
  })
  afterEach(() => vi.unstubAllEnvs())

  it('writes down the model and the voice the first scene is read in', async () => {
    const pinned = await pinSpeechVoice({ provider: 'openrouter', speed: 1.1 }, 'Water on the moon.', catalogue)
    expect(pinned).toEqual({ provider: 'openrouter', speed: 1.1, model: DEFAULT_TTS_MODEL, voiceId: DEFAULT_TTS_VOICE })
  })

  it('keeps a model and a voice the work already has, whatever the settings say now', async () => {
    vi.stubEnv('OPENROUTER_TTS_MODEL', 'other/tts')
    const voice = { provider: 'openrouter' as const, model: DEFAULT_TTS_MODEL, voiceId: 'sarah' }
    expect(await pinSpeechVoice(voice, 'Water on the moon.', catalogue)).toEqual(voice)
  })

  it('pins nothing when the speech model is not in the catalogue', async () => {
    vi.stubEnv('OPENROUTER_TTS_MODEL', 'gone/tts')
    expect(await pinSpeechVoice({ provider: 'openrouter' }, 'Water on the moon.', catalogue)).toBeNull()
  })
})

describe('getTts', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('uses OpenRouter with its key and the mock without, unless TTS_PROVIDER says otherwise', () => {
    vi.stubEnv('TTS_PROVIDER', '')
    vi.stubEnv('OPENROUTER_API_KEY', '')
    expect(getTts().name).toBe('mock')
    vi.stubEnv('OPENROUTER_API_KEY', 'or-key')
    expect(getTts().name).toBe('openrouter')
    vi.stubEnv('TTS_PROVIDER', 'mock')
    expect(getTts().name).toBe('mock')
    vi.stubEnv('TTS_PROVIDER', 'openrouter')
    expect(getTts().name).toBe('openrouter')
  })

  it('ignores an override value left over from an older deployment', () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'or-key')
    vi.stubEnv('TTS_PROVIDER', 'sonic')
    expect(getTts().name).toBe('openrouter')
  })
})
