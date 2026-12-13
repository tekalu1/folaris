import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_IMAGE_MODEL } from '../../../shared/settings'
import {
  type ModelParams,
  generateImage,
  modelParams,
  pickResolution,
  planRequest,
  resetModelCatalogue,
} from './openrouter'
import { getImage } from './index'

/** `supported_parameters` as OpenRouter really returns them (trimmed). */
const SEEDREAM: ModelParams = {
  resolution: { type: 'enum', values: ['2K', '4K'] },
  aspect_ratio: { type: 'enum', values: ['1:1', '2:3', '9:16', '16:9', 'auto'] },
  n: { type: 'range', min: 1, max: 4 },
  seed: { type: 'boolean' },
}

/** OpenAI: no `resolution`, has `quality`, and cannot do 9:16. */
const GPT_IMAGE_MINI: ModelParams = {
  aspect_ratio: { type: 'enum', values: ['1:1', '3:2', '2:3', 'auto'] },
  quality: { type: 'enum', values: ['auto', 'low', 'medium', 'high'] },
  n: { type: 'range', min: 1, max: 10 },
}

const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function imageResponse(cost = 0.035): Response {
  return jsonResponse({
    data: [{ b64_json: PIXEL, media_type: 'image/png' }],
    usage: { cost },
  })
}

let tmp: string

beforeEach(async () => {
  resetModelCatalogue()
  process.env.OPENROUTER_API_KEY = 'test-key'
  delete process.env.OPENROUTER_IMAGE_MODEL
  delete process.env.OPENROUTER_IMAGE_RESOLUTION
  delete process.env.OPENROUTER_IMAGE_QUALITY
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'or-image-'))
})

afterEach(async () => {
  vi.restoreAllMocks()
  delete process.env.OPENROUTER_API_KEY
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('getImage', () => {
  const keys = ['IMAGE_PROVIDER', 'OPENROUTER_API_KEY', 'OPENROUTER_IMAGE_MODEL']
  beforeEach(() => keys.forEach((k) => delete process.env[k]))
  afterEach(() => keys.forEach((k) => delete process.env[k]))

  it('obeys IMAGE_PROVIDER over the key', () => {
    process.env.OPENROUTER_API_KEY = 'o'
    process.env.IMAGE_PROVIDER = 'openrouter'
    expect(getImage().name).toBe('openrouter')
    process.env.IMAGE_PROVIDER = 'mock'
    expect(getImage().name).toBe('mock')
  })

  it('draws on OpenRouter as soon as there is a key', () => {
    process.env.OPENROUTER_API_KEY = 'o'
    expect(getImage().name).toBe('openrouter')
    process.env.OPENROUTER_IMAGE_MODEL = 'bytedance-seed/seedream-5-0-lite'
    expect(getImage().name).toBe('openrouter')
  })

  it('falls back to the mock with no keys at all', () => {
    expect(getImage().name).toBe('mock')
  })
})

describe('pickResolution', () => {
  it('takes the wanted value when the model has it', () => {
    expect(pickResolution(['1K', '2K', '4K'], '2K')).toBe('2K')
  })

  it('falls back to the largest value that is still no bigger', () => {
    expect(pickResolution(['1K'], '2K')).toBe('1K')
    expect(pickResolution(['512', '1K'], '2K')).toBe('1K')
  })

  it('sends nothing rather than something too big', () => {
    expect(pickResolution(['4K'], '2K')).toBeUndefined()
  })
})

describe('planRequest', () => {
  it('asks for 9:16 at 2K and leaves out what the model does not take', () => {
    const { body, aspectRatio } = planRequest('m', 'p', SEEDREAM, {})
    expect(body).toEqual({ model: 'm', prompt: 'p', n: 1, aspect_ratio: '9:16', resolution: '2K' })
    expect(body).not.toHaveProperty('quality')
    expect(body).not.toHaveProperty('output_format')
    expect(aspectRatio).toBe('9:16')
  })

  it('drops resolution for a model without it and adds OpenAI quality', () => {
    const { body, aspectRatio } = planRequest('m', 'p', GPT_IMAGE_MINI, {})
    expect(body).not.toHaveProperty('resolution')
    expect(body.quality).toBe('medium')
    // 9:16 is not on offer, so 2:3 is asked for and cropped afterwards.
    expect(body.aspect_ratio).toBe('2:3')
    expect(aspectRatio).toBe('2:3')
  })

  it('honours the env overrides when the model supports them', () => {
    const env = { OPENROUTER_IMAGE_RESOLUTION: '4K', OPENROUTER_IMAGE_QUALITY: 'high' }
    expect(planRequest('m', 'p', SEEDREAM, env).body.resolution).toBe('4K')
    expect(planRequest('m', 'p', GPT_IMAGE_MINI, env).body.quality).toBe('high')
  })

  it('ignores a quality the model does not list', () => {
    const grok: ModelParams = {
      aspect_ratio: { type: 'enum', values: ['9:16'] },
      quality: { type: 'enum', values: ['low', 'medium'] },
    }
    expect(planRequest('m', 'p', grok, { OPENROUTER_IMAGE_QUALITY: 'high' }).body).not.toHaveProperty(
      'quality',
    )
  })

  it('asks for jpeg only where it is offered', () => {
    const flux: ModelParams = {
      aspect_ratio: { type: 'enum', values: ['9:16'] },
      output_format: { type: 'enum', values: ['png', 'jpeg'] },
    }
    expect(planRequest('m', 'p', flux, {}).body.output_format).toBe('jpeg')
    const vector: ModelParams = {
      aspect_ratio: { type: 'enum', values: ['9:16'] },
      output_format: { type: 'enum', values: ['svg'] },
    }
    expect(planRequest('m', 'p', vector, {}).body).not.toHaveProperty('output_format')
  })

  it('sends only the universal minimum when the catalogue is unknown', () => {
    const { body } = planRequest('m', 'p', null, { OPENROUTER_IMAGE_RESOLUTION: '2K' })
    expect(body).toEqual({ model: 'm', prompt: 'p', n: 1, aspect_ratio: '9:16' })
  })
})

describe('modelParams', () => {
  it('reads the catalogue once and answers from the cache after that', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ data: [{ id: 'a/b', supported_parameters: SEEDREAM }] }),
    ) as unknown as typeof fetch

    expect(await modelParams('a/b', fetchImpl)).toEqual(SEEDREAM)
    expect(await modelParams('a/b', fetchImpl)).toEqual(SEEDREAM)
    expect(await modelParams('nope/nope', fetchImpl)).toBeNull()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(String((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain(
      '/images/models',
    )
  })

  it('degrades to null when the catalogue cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetchImpl = vi.fn(async () => jsonResponse({}, 404)) as unknown as typeof fetch
    expect(await modelParams('a/b', fetchImpl)).toBeNull()
  })
})

describe('generateImage', () => {
  it('parses the reply, writes the file and logs the cost on one line', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetchImpl = vi.fn(async () => imageResponse(0.035)) as unknown as typeof fetch
    const outFile = path.join(tmp, 'a.png')

    const result = await generateImage({ query: 'Morning park' }, {
      outFile,
      model: 'bytedance-seed/seedream-5-0-lite',
      params: SEEDREAM,
      fetchImpl,
    })

    expect(result.cost).toBe(0.035)
    expect(await fs.readFile(outFile)).toEqual(Buffer.from(PIXEL, 'base64'))

    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes('cost='))
    expect(line).toMatch(
      /^\[image\/openrouter] bytedance-seed\/seedream-5-0-lite cost=\$0\.035 in \d+\.\ds$/,
    )
  })

  it('sends the model, the prompt and no unsupported parameter', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetchImpl = vi.fn(async () => imageResponse()) as unknown as typeof fetch

    await generateImage({ query: 'Tokyo at night', theme: 'Tokyo Tower history', narration: 'However, More to come.' }, {
      outFile: path.join(tmp, 'b.png'),
      params: GPT_IMAGE_MINI,
      fetchImpl,
    })

    const calls = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls
    const init = calls[0][1] as RequestInit
    expect(String(calls[0][0])).toBe('https://openrouter.ai/api/v1/images')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key')
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    expect(body.model).toBe(DEFAULT_IMAGE_MODEL)
    expect(String(body.prompt)).toContain('Tokyo at night')
    // The scene's instruction alone is a fragment; what the video is about and
    // what is being said over the picture have to travel with it.
    expect(String(body.prompt)).toContain('Tokyo Tower history')
    expect(String(body.prompt)).toContain('However, More to come.')
    expect(body).not.toHaveProperty('resolution')
    expect(body).not.toHaveProperty('output_format')
    expect(body.quality).toBe('medium')
  })

  it('crops when the model could only draw 2:3, and does not when it drew 9:16', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetchImpl = vi.fn(async () => imageResponse()) as unknown as typeof fetch
    const crop = vi.fn(async (bytes: Buffer, outFile: string, _mediaType: string) => {
      await fs.writeFile(outFile, bytes)
    })

    await generateImage({ query: 'Meeting room' }, {
      outFile: path.join(tmp, 'c.png'),
      params: GPT_IMAGE_MINI,
      fetchImpl,
      crop,
    })
    expect(crop).toHaveBeenCalledTimes(1)
    expect(crop.mock.calls[0][2]).toBe('image/png')

    await generateImage({ query: 'Meeting room' }, {
      outFile: path.join(tmp, 'd.png'),
      params: SEEDREAM,
      fetchImpl,
      crop,
    })
    expect(crop).toHaveBeenCalledTimes(1)
  })

  it('draws a 16:9 work at 16:9, and crops to the format when the model has nothing near it', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetchImpl = vi.fn(async () => imageResponse()) as unknown as typeof fetch
    const crop = vi.fn(async (bytes: Buffer, outFile: string, _mediaType: string, _format?: string) => {
      await fs.writeFile(outFile, bytes)
    })

    // 16:9 is on offer: asked for as it is, nothing to crop.
    await generateImage({ query: 'Meeting room', format: '16:9' }, { outFile: path.join(tmp, 'w.png'), params: SEEDREAM, fetchImpl, crop })
    expect(crop).not.toHaveBeenCalled()
    const body = JSON.parse(String(((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as RequestInit).body)) as Record<string, unknown>
    expect(body.aspect_ratio).toBe('16:9')
    expect(String(body.prompt)).toContain('Landscape short video (16:9)')

    // The model lists 2:3, 3:2 and 1:1: 3:2 is nearest to 16:9, and the picture is cropped to 16:9 afterwards.
    await generateImage({ query: 'Meeting room', format: '16:9' }, { outFile: path.join(tmp, 'w2.png'), params: GPT_IMAGE_MINI, fetchImpl, crop })
    expect(planRequest('m', 'p', GPT_IMAGE_MINI, {}, '16:9').aspectRatio).toBe('3:2')
    expect(crop).toHaveBeenCalledTimes(1)
    expect(crop.mock.calls[0][3]).toBe('16:9')
  })

  it('turns a refused key into a sentence the screen can show', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetchImpl = vi.fn(async () => jsonResponse({ error: { message: 'no' } }, 401)) as unknown as typeof fetch
    await expect(
      generateImage({ query: 'x' }, { outFile: path.join(tmp, 'e.png'), params: SEEDREAM, fetchImpl }),
    ).rejects.toMatchObject({ code: 'image_auth' })
  })

  it('fails clearly when the reply carries no picture', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetchImpl = vi.fn(async () => jsonResponse({ data: [] })) as unknown as typeof fetch
    await expect(
      generateImage({ query: 'x' }, { outFile: path.join(tmp, 'f.png'), params: SEEDREAM, fetchImpl }),
    ).rejects.toMatchObject({ code: 'image_empty' })
  })

  it('refuses to run without a key', async () => {
    delete process.env.OPENROUTER_API_KEY
    await expect(
      generateImage({ query: 'x' }, { outFile: path.join(tmp, 'g.png'), params: SEEDREAM }),
    ).rejects.toMatchObject({ code: 'no_key' })
  })
})
