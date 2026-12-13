import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetSettingsCatalogue } from '../openrouter-models'
import { RESEARCH_MODEL_UNSUPPORTED, factsFrom, openrouterResearch, researchModel, sourcesFrom, withCitedUrls, sameSource, supportedFacts } from './openrouter'

const DEFAULT_RESEARCH = 'deepseek/deepseek-v4.1-flash'
// What the saved settings say about research: the model it was given, whether it still has to be chosen again,
// and the kind of connection it sits on.
const selection = vi.hoisted(() => ({ research: 'deepseek/deepseek-v4.1-flash', reselect: false, kind: 'openrouter' }))
vi.mock('../../settings', () => ({
  roleSelection: () => ({
    connection: { id: selection.kind === 'openrouter' ? 'or-env' : 'oai-1', name: selection.kind === 'openrouter' ? 'OpenRouter Environment' : 'Other company', kind: selection.kind,
      baseUrl: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1', key: process.env.OPENROUTER_API_KEY },
    model: selection.research,
  }),
  researchNeedsReselect: () => selection.reselect,
  envConnection: () => ({ baseUrl: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1', key: process.env.OPENROUTER_API_KEY, keyTail: '' }),
}))
afterEach(() => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs()
  selection.research = DEFAULT_RESEARCH; selection.reselect = false; selection.kind = 'openrouter'
})

const modelList = (supported: string[]) => new Response(JSON.stringify({ data: [{ id: DEFAULT_RESEARCH, supported_parameters: supported }] }))
const stream = (content: string, annotations?: unknown[]) => new Response(
  `data: ${JSON.stringify({ choices: [{ delta: { content, ...(annotations ? { annotations } : {}) }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
  { headers: { 'content-type': 'text/event-stream' } },
)
const citation = { type: 'url_citation', url_citation: { url: 'https://example.com/report', content: 'The committee in 2026 released a report.' } }

describe('researchModel', () => {
  it('is the model chosen for research, without the :online suffix', () => {
    selection.research = 'vendor/research:online'
    expect(researchModel()).toBe('vendor/research')
  })
  it('does not follow the text model: it is whatever research was given', () => {
    expect(researchModel()).toBe(DEFAULT_RESEARCH)
  })
})

describe('what stops a research run before it searches (cause-specific)', () => {
  const run = () => openrouterResearch.run({ theme: 'Report', targetSec: 30 })
  it('says to choose again when research was never given a model of its own', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'private-test-key')
    selection.reselect = true
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(run()).rejects.toMatchObject({ code: 'research_model_unsupported', userMessage: RESEARCH_MODEL_UNSUPPORTED })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(RESEARCH_MODEL_UNSUPPORTED).toBe('Select a research model with search support in Admin.')
  })
  it('refuses a connection that is not OpenRouter, without a request', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'private-test-key')
    selection.kind = 'openai'
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(run()).rejects.toMatchObject({ code: 'research_model_unsupported' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('refuses a model the list says has no tools, before any chat request', async () => {
    resetSettingsCatalogue()
    vi.stubEnv('OPENROUTER_API_KEY', 'private-test-key')
    const mock = vi.fn(async (input: unknown) => String(input).endsWith('/models') ? modelList(['response_format']) : Response.json({}))
    vi.stubGlobal('fetch', mock)
    await expect(run()).rejects.toMatchObject({ code: 'research_model_unsupported', userMessage: RESEARCH_MODEL_UNSUPPORTED })
    expect(mock.mock.calls.filter(([url]) => String(url).endsWith('/chat/completions'))).toHaveLength(0)
  })
})

describe('did the search run?', () => {
  it('returns what a model with tools said from memory (no citation at all) as unconfirmed, with a warning, and does not retry', async () => {
    resetSettingsCatalogue()
    vi.stubEnv('OPENROUTER_API_KEY', 'private-test-key')
    const mock = vi.fn(async (input: unknown) => String(input).endsWith('/models')
      ? modelList(['tools', 'response_format'])
      : stream(JSON.stringify({ facts: [{ text: 'From memory', urls: ['https://example.com/x'] }] })))
    vi.stubGlobal('fetch', mock)
    const memo = await openrouterResearch.run({ theme: 'Report', targetSec: 30 })
    expect(memo.facts).toMatchObject([{ text: 'From memory', unverified: true, unverifiedReason: expect.stringContaining('quote') }])
    expect(memo.warnings).toEqual(expect.arrayContaining([expect.stringContaining('skipped web search')]))
    expect(mock.mock.calls.filter(([url]) => String(url).endsWith('/chat/completions'))).toHaveLength(1)
  })
})

describe('a reply that did not arrive', () => {
  const memo = JSON.stringify({ facts: [{ text: 'The committee in 2026 released a report.', urls: ['https://example.com/report'], evidence: { url: 'https://example.com/report', quote: 'The committee in 2026 released a report.' } }] })
  const noEnd = () => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: '' } }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  const handler = (chats: (() => Response)[]) => {
    let n = 0
    return vi.fn(async (input: unknown, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return modelList(['tools'])
      if (String(input).includes('example.com')) return new Response('The committee in 2026 released a report.')
      if (!JSON.parse(String(init?.body)).tools) return Response.json({ choices: [{ message: { content: '{"reviews":[{"index":0,"supported":true}]}' } }] })
      const make = chats[Math.min(n, chats.length - 1)]
      n += 1
      return make()
    })
  }
  it('asks again after an empty stream and goes on with the next one that has text', async () => {
    resetSettingsCatalogue()
    vi.stubEnv('OPENROUTER_API_KEY', 'private-test-key')
    vi.stubEnv('RESEARCH_EMPTY_RETRY_WAIT_MS', '1')
    const mock = handler([noEnd, noEnd, () => stream(memo, [citation])])
    vi.stubGlobal('fetch', mock)
    const body = await openrouterResearch.run({ theme: 'Report', targetSec: 30 })
    expect(body.facts).toHaveLength(1)
    const searches = mock.mock.calls.filter(([url, init]) => String(url).endsWith('/chat/completions') && JSON.parse(String((init as RequestInit).body)).tools)
    expect(searches).toHaveLength(3)
  })
  it('gives up after 2 more tries with its own cause (not "no facts")', async () => {
    resetSettingsCatalogue()
    vi.stubEnv('OPENROUTER_API_KEY', 'private-test-key')
    vi.stubEnv('RESEARCH_EMPTY_RETRY_WAIT_MS', '1')
    const mock = handler([noEnd])
    vi.stubGlobal('fetch', mock)
    await expect(openrouterResearch.run({ theme: 'Report', targetSec: 30 })).rejects.toMatchObject({
      code: 'empty_reply', userMessage: expect.stringContaining('Empty research response'),
    })
    expect(mock.mock.calls.filter(([url]) => String(url).endsWith('/chat/completions'))).toHaveLength(3)
  })
})

describe('openrouterResearch.run', () => {
  it('does not cap the output of the research call', async () => {
    resetSettingsCatalogue()
    vi.stubEnv('OPENROUTER_API_KEY', 'private-test-key')
    const requests: Record<string, unknown>[] = []
    const memo = JSON.stringify({ queries: ['Pipes'], facts: [{ text: 'Pipe length about 740000km.', urls: ['https://www.mlit.go.jp/a.pdf'], evidence: { url: 'https://www.mlit.go.jp/a.pdf', quote: 'Pipe length about 740000km.' } }] })
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'deepseek/deepseek-v4.1-flash', supported_parameters: ['tools', 'response_format', 'reasoning'], reasoning: { supported_efforts: ['max', 'high', 'low'] } }] }))
      if (String(input).endsWith('/a.pdf')) return new Response('Pipe length about 740000km.')
      requests.push(JSON.parse(String(init?.body)))
      if (!requests.at(-1)?.tools) return Response.json({ choices: [{ message: { content: '{"reviews":[{"index":0,"supported":true}]}' } }] })
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: memo }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    }))
    const body = await openrouterResearch.run({ theme: 'Pipes https://www.mlit.go.jp/a.pdf', targetSec: 30 })
    expect(body.facts).toHaveLength(1)
    expect(requests[0]).toMatchObject({ model: 'deepseek/deepseek-v4.1-flash', reasoning: { effort: 'low' }, response_format: { type: 'json_object' }, tools: [{ type: 'openrouter:web_search' }] })
    expect(requests[0]).not.toHaveProperty('max_tokens')
    expect(JSON.stringify(requests[0].messages)).toContain('Pipe length about 740000km.')
  })
})

describe('source grounding', () => {
  it('does not repair a homepage into an article, a sibling article, or another query', () => {
    expect(sameSource('https://example.com/', 'https://example.com/article')).toBe(false)
    expect(sameSource('https://example.com/a', 'https://example.com/ab')).toBe(false)
    expect(sameSource('https://example.com/a?id=1', 'https://example.com/a?id=2')).toBe(false)
    expect(sameSource('https://example.com/a?utm_source=x#section', 'https://example.com/a/')).toBe(true)
  })
  it('requires an actual passage and drops invented quotes even on reachable sites', () => {
    const source = withCitedUrls([], [{ urls: ['https://example.com/article'] }])[0]
    source.excerpt = 'Council in 2026 published findings.'
    const fact = { text: source.excerpt, evidence: { url: source.url, quote: source.excerpt } }
    expect(supportedFacts([fact], [source])).toHaveLength(1)
    expect(supportedFacts([{ ...fact, evidence: { ...fact.evidence, quote: 'All councilors convicted.' } }], [source])).toHaveLength(0)
    expect(supportedFacts([{ ...fact, evidence: { ...fact.evidence, url: 'https://example.com/' } }], [source])).toHaveLength(0)
    expect(supportedFacts([{ text: 'No evidence' }], [source])).toHaveLength(0)
  })
  it('retains a grounded subset and reports unverified claims without retrying everything', async () => {
    resetSettingsCatalogue()
    vi.stubEnv('OPENROUTER_API_KEY', 'private-test-key')
    const quote = 'The committee in 2026 released a report.'
    const mock = vi.fn(async (input: unknown, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return new Response(JSON.stringify({ data: [] }))
      if (!JSON.parse(String(init?.body)).tools) return Response.json({ choices: [{ message: { content: '{"reviews":[{"index":0,"supported":true},{"index":1,"supported":false,"reason":"Date mismatch"}]}' } }] })
      return Response.json({ choices: [{ message: {
        content: JSON.stringify({ facts: [
          { text: quote, urls: ['https://example.com/report'], evidence: { url: 'https://example.com/report', quote } },
          { text: 'Unsupported motive', urls: ['https://example.com/report'] },
          { text: '2025 report', urls: ['https://example.com/report'], evidence: { url: 'https://example.com/report', quote } },
        ], unverified: ['Unknown motive'] }),
        annotations: [{ type: 'url_citation', url_citation: { url: 'https://example.com/report', content: quote } }],
      } }] })
    })
    vi.stubGlobal('fetch', mock)
    const memo = await openrouterResearch.run({ theme: 'Report', targetSec: 30 })
    // Nothing is thrown away: the one that checked out is confirmed, the other two stay with the reason they could not be.
    expect(memo.facts).toHaveLength(3)
    expect(memo.facts[0].unverified).toBeUndefined()
    expect(memo.facts[1]).toMatchObject({ text: 'Unsupported motive', unverified: true, unverifiedReason: expect.stringContaining('quote') })
    expect(memo.facts[2]).toMatchObject({ unverified: true, unverifiedReason: 'Date mismatch' })
    expect(memo.warnings).toEqual(['Unknown motive'])
    expect(mock.mock.calls.filter(([url]) => String(url).endsWith('/chat/completions'))).toHaveLength(2)
  })
  it('keeps the facts, all unconfirmed, when the checking pass cannot be read', async () => {
    resetSettingsCatalogue()
    vi.stubEnv('OPENROUTER_API_KEY', 'private-test-key')
    const quote = 'The committee in 2026 released a report.'
    const mock = vi.fn(async (input: unknown, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return new Response(JSON.stringify({ data: [] }))
      if (!JSON.parse(String(init?.body)).tools) return Response.json({ choices: [{ message: { content: 'not json at all' } }] })
      return Response.json({ choices: [{ message: {
        content: JSON.stringify({ facts: [{ text: quote, urls: ['https://example.com/report'], evidence: { url: 'https://example.com/report', quote } }] }),
        annotations: [{ type: 'url_citation', url_citation: { url: 'https://example.com/report', content: quote } }],
      } }] })
    })
    vi.stubGlobal('fetch', mock)
    const memo = await openrouterResearch.run({ theme: 'Report', targetSec: 30 })
    expect(memo.facts).toMatchObject([{ text: quote, unverified: true, unverifiedReason: expect.stringContaining('verification') }])
  })
  it('returns an empty result with a note on what to add (no error, no second try), without declaring the event nonexistent', async () => {
    resetSettingsCatalogue()
    vi.stubEnv('OPENROUTER_API_KEY', 'private-test-key')
    const mock = vi.fn(async (url: unknown) => String(url).endsWith('/models')
      ? Response.json({data:[]})
      : Response.json({choices:[{message:{content:'{"facts":[],"unverified":["Unknown identity"]}',annotations:[citation]}}]}))
    vi.stubGlobal('fetch',mock)
    const memo = await openrouterResearch.run({theme:'Incident',targetSec:30})
    expect(memo.facts).toEqual([])
    expect(memo.warnings).toEqual(expect.arrayContaining(['Unknown identity', expect.stringContaining('names, dates or the original URL')]))
    expect(mock.mock.calls.filter(([url])=>String(url).endsWith('/chat/completions'))).toHaveLength(1)
  })
})

/**
 * The sources are the whole point of the research stage, and the way they
 * arrive is not obvious: OpenRouter annotates the prose it wrote, this call
 * asks for JSON, and so the annotation list comes back empty against a reply
 * full of real government PDFs. These tests pin both halves.
 */

describe('sourcesFrom', () => {
  it('keeps the router s own title and excerpt, once per URL', () => {
    const sources = sourcesFrom(
      [
        {
          type: 'url_citation',
          url_citation: {
            url: 'https://www.mlit.go.jp/a.pdf',
            title: 'Pipe condition',
            content: '  Pipe length\nabout 740000km  ',
          },
        },
        { type: 'url_citation', url_citation: { url: 'https://www.mlit.go.jp/a.pdf' } },
      ],
      6,
    )
    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatchObject({
      id: 'src1',
      domain: 'mlit.go.jp',
      title: 'Pipe condition',
      excerpt: 'Pipe length about 740000km',
    })
  })
})

describe('withCitedUrls', () => {
  it('turns the URLs in the JSON into sources when nothing was annotated', () => {
    const sources = withCitedUrls(
      [],
      [
        { text: 'Pipe length about 740000km.', urls: ['https://www.mlit.go.jp/a.pdf'] },
        { text: 'Renewal rate 0.64%.', urls: ['https://www.mhlw.go.jp/b.pdf'] },
      ],
    )
    expect(sources.map((s) => s.id)).toEqual(['src1', 'src2'])
    expect(sources[0]).toMatchObject({ title: 'mlit.go.jp', domain: 'mlit.go.jp', excerpt: '' })
  })

  it('does not duplicate a URL the router already annotated', () => {
    const annotated = sourcesFrom(
      [
        {
          type: 'url_citation',
          url_citation: { url: 'https://www.mlit.go.jp/a.pdf?utm_source=openai', title: 'Source' },
        },
      ],
      6,
    )
    const sources = withCitedUrls(annotated, [
      { text: 'Same source.', urls: ['https://www.mlit.go.jp/a.pdf'] },
    ])
    expect(sources).toHaveLength(1)
    expect(sources[0].title).toBe('Source')
  })
})

describe('factsFrom', () => {
  it('resolves cited URLs to source ids and numbers the facts', () => {
    const sources = withCitedUrls(
      [],
      [{ text: 'x', urls: ['https://a.example/p'] }, { text: 'y', urls: ['https://b.example/q'] }],
    )
    const facts = factsFrom(
      [
        { text: ' First\nfact. ', urls: ['https://a.example/p'] },
        { text: 'Second.', urls: ['https://b.example/q', 'https://a.example/p'] },
        { text: '', urls: [] },
      ],
      sources,
    )
    expect(facts).toEqual([
      { id: 'f1', text: 'First fact.', sourceIds: ['src1'] },
      { id: 'f2', text: 'Second.', sourceIds: ['src2', 'src1'] },
    ])
  })

  it('drops a fact with no usable source', () => {
    const facts = factsFrom([{ text: 'No source.', urls: ['not a url'] }], [])
    expect(facts).toEqual([])
  })
})
