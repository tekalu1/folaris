import { beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeModelId, validModelId } from '../../shared/settings'
import { completionParameters, modelSupportsTools, priceTokens, researchModelChoices, resetSettingsCatalogue, verifyModels } from './openrouter-models'

const settings = {textModel:'qwen/qwen3.8-flash',imageModel:'meta/muse-image'}
const text = [{id:settings.textModel,architecture:{output_modalities:['text']},supported_parameters:['response_format','reasoning'],reasoning:{supports_max_tokens:true}}, {id:'vendor/plain',architecture:{output_modalities:['text']},supported_parameters:['max_tokens']}]
const fetcher = vi.fn(async (url: string | URL | Request) => new Response(JSON.stringify({data:String(url).endsWith('/images/models') ? [{id:settings.imageModel}] : text})))
beforeEach(() => { resetSettingsCatalogue(); fetcher.mockClear() })

describe('model settings validation', () => {
  it('normalizes pasted IDs and official model URLs without breaking variants', () => {
    expect(normalizeModelId(' https://openrouter.ai/qwen/qwen3.8-flash?ref=app#pricing ', 'text')).toBe(settings.textModel)
    expect(normalizeModelId('openrouter/qwen/qwen3.8-flash:online:nitro','text')).toBe(settings.textModel+':nitro')
    expect(normalizeModelId('openrouter/auto','text')).toBe('openrouter/auto')
    expect(normalizeModelId('vendor/model:free:online','text')).toBe('vendor/model:free')
    expect(validModelId(normalizeModelId('https://unrelated.example/vendor/model','text'))).toBe(false)
  })
  it("accepts only supported sources", () => {
    expect(validModelId('qwen-3.8-27b')).toBe(false)
    expect(validModelId('--model')).toBe(false)
    expect(validModelId('qwen/qwen3.8-27b')).toBe(true)
  })
  it('names the research model in its own error', async () => {
    await expect(verifyModels({...settings,researchModel:'vendor/unknown'}, fetcher)).rejects.toMatchObject({code:'unknown_research_model',userMessage:expect.stringContaining('Research model')})
  })
  it('checks text and image IDs against their respective catalogues and caches results', async () => {
    await verifyModels(settings, fetcher)
    await verifyModels(settings, fetcher)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await expect(verifyModels({...settings,textModel:'vendor/unknown'}, fetcher)).rejects.toMatchObject({code:'unknown_text_model'})
    await expect(verifyModels({...settings,imageModel:settings.textModel}, fetcher)).rejects.toMatchObject({code:'unknown_image_model'})
    await expect(verifyModels({...settings,researchModel:'vendor/unknown'}, fetcher)).rejects.toMatchObject({code:'unknown_research_model'})
  })
  it('does not call an unavailable catalogue an invalid model', async () => {
    await expect(verifyModels(settings, vi.fn(async()=>new Response('',{status:503})))).rejects.toMatchObject({code:'model_catalogue_unavailable'})
    await expect(verifyModels(settings, fetcher)).resolves.toBeUndefined()
  })
  describe('the models research can use (those that list the search tool)', () => {
    const searchable = { id: 'vendor/searcher', architecture: { output_modalities: ['text'] }, supported_parameters: ['tools', 'response_format'] }
    const noTools = { id: 'vendor/no-tools', architecture: { output_modalities: ['text'] }, supported_parameters: ['response_format'] }
    const unnamed = { id: 'vendor/unnamed', architecture: { output_modalities: ['text'] } }
    const imageOnly = { id: 'vendor/picture', architecture: { output_modalities: ['image'] }, supported_parameters: ['tools'] }
    const list = vi.fn(async () => new Response(JSON.stringify({ data: [searchable, noTools, unnamed, imageOnly] })))
    const BASE = 'https://or.example.com/api/v1'

    it('offers only the text models whose parameters name tools', async () => {
      expect(await researchModelChoices(BASE, list)).toEqual([{ id: 'vendor/searcher' }])
    })
    it('says true / false as the list does, and undefined when it cannot say', async () => {
      expect(await modelSupportsTools('vendor/searcher', BASE, list)).toBe(true)
      expect(await modelSupportsTools('vendor/searcher:nitro', BASE, list)).toBe(true)
      expect(await modelSupportsTools('vendor/no-tools', BASE, list)).toBe(false)
      expect(await modelSupportsTools('vendor/unnamed', BASE, list)).toBeUndefined()
      expect(await modelSupportsTools('vendor/not-listed', BASE, list)).toBeUndefined()
      resetSettingsCatalogue()
      expect(await modelSupportsTools('vendor/searcher', BASE, vi.fn(async () => new Response('', { status: 503 })))).toBeUndefined()
    })
    it('refuses a model without the tool when it is saved as the research model, and lets an unknown one through', async () => {
      await expect(verifyModels({ textModel: 'vendor/searcher', imageModel: 'vendor/picture', researchModel: 'vendor/no-tools' }, list)).rejects.toMatchObject({ code: 'unsupported_research_model', userMessage: expect.stringContaining('search tools') })
      await expect(verifyModels({ textModel: 'vendor/searcher', imageModel: 'vendor/picture', researchModel: 'vendor/unnamed' }, list)).resolves.toBeUndefined()
      await expect(verifyModels({ textModel: 'vendor/searcher', imageModel: 'vendor/picture', researchModel: 'vendor/searcher' }, list)).resolves.toBeUndefined()
    })
  })
  it('limits reasoning and requests JSON only when the model supports them, without capping the output', async () => {
    expect(await completionParameters(settings.textModel+':online', {json:true}, fetcher)).toEqual({reasoning:{max_tokens:1024},response_format:{type:'json_object'}})
    expect(await completionParameters('vendor/plain', {json:true}, fetcher)).toEqual({})
    expect(await completionParameters(settings.textModel, {}, fetcher)).toEqual({reasoning:{max_tokens:1024}})
  })
  it('does not fall back to an output cap when the catalogue is unavailable', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect(await completionParameters(settings.textModel, {json:true}, vi.fn(async()=>new Response('',{status:503})))).toEqual({})
      expect(log).toHaveBeenCalledTimes(1)
      expect(String(log.mock.calls[0][0])).toContain('HTTP 503')
    } finally { log.mockRestore() }
  })
})

describe('the video model', () => {
  const clips = [
    { id: 'google/veo-3.1-lite', supported_aspect_ratios: ['16:9', '9:16'] },
    { id: 'vendor/upscale', supported_aspect_ratios: null },
  ]
  const both = vi.fn(async (url: string | URL | Request) => {
    const u = String(url)
    return new Response(JSON.stringify({ data: u.endsWith('/videos/models') ? clips : u.endsWith('/images/models') ? [{ id: settings.imageModel }] : text }))
  })
  it('is checked against the video catalogue, and only when one is named', async () => {
    await expect(verifyModels({ ...settings, videoModel: 'google/veo-3.1-lite' }, both)).resolves.toBeUndefined()
    await expect(verifyModels({ ...settings, videoModel: 'vendor/unknown' }, both)).rejects.toMatchObject({ code: 'unknown_video_model' })
    // a model that takes a video in, not words, is listed but is not one to make clips with
    await expect(verifyModels({ ...settings, videoModel: 'vendor/upscale' }, both)).rejects.toMatchObject({ code: 'unsupported_video_model' })
    both.mockClear()
    resetSettingsCatalogue()
    await verifyModels(settings, both)
    expect(both.mock.calls.map(([u]) => String(u)).some((u) => u.endsWith('/videos/models'))).toBe(false)
  })
})

describe('priceTokens', () => {
  const listed = (pricing: Record<string, string>) => (async () => new Response(JSON.stringify({ data: [{ id: 'vendor/priced', pricing }] }))) as unknown as typeof fetch

  it('prices input, cached input and output at their listed rates', async () => {
    resetSettingsCatalogue()
    const cost = await priceTokens('vendor/priced', { inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 400_000 },
      listed({ prompt: '0.000002', completion: '0.00001', input_cache_read: '0.0000002' }))
    expect(cost).toBeCloseTo(600_000 * 0.000002 + 400_000 * 0.0000002 + 100_000 * 0.00001)
  })

  it('prices cached input as ordinary input when no cache rate is listed', async () => {
    resetSettingsCatalogue()
    const cost = await priceTokens('vendor/priced:nitro', { inputTokens: 1000, outputTokens: 0, cacheReadTokens: 500 }, listed({ prompt: '0.001', completion: '0.002' }))
    expect(cost).toBeCloseTo(1)
  })

  it('knows nothing of a model or a price that is not listed', async () => {
    resetSettingsCatalogue()
    expect(await priceTokens('vendor/other', { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 }, listed({ prompt: '1', completion: '1' }))).toBeUndefined()
    resetSettingsCatalogue()
    expect(await priceTokens('vendor/priced', { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 }, listed({}))).toBeUndefined()
  })
})
