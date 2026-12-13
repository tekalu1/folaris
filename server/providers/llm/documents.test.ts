import { expect, it, vi, afterEach } from 'vitest'
import { checkLine, draftScript, support, verifyWriting, writingProvider } from './documents'
import { nasa } from './nasa.test-data'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('defaults to the configured script connection and honors explicit overrides', () => {
  vi.stubEnv('FOLARIS_FAKE', undefined)
  vi.stubEnv('LLM_PROVIDER', undefined)
  vi.stubEnv('OPENROUTER_API_KEY', 'test-only')
  vi.stubEnv('SUBQ_API_KEY', 'test-only')
  expect(writingProvider(nasa)).toBe('openrouter')
  vi.stubEnv('LLM_PROVIDER', 'subq')
  expect(writingProvider(nasa)).toBe('subq')
  vi.stubEnv('LLM_PROVIDER', undefined)
  vi.stubEnv('OPENROUTER_API_KEY', undefined)
  expect(writingProvider(nasa)).toBe('subq')
  vi.stubEnv('SUBQ_API_KEY', undefined)
  expect(writingProvider(nasa)).toBe('mock')
})

it('ignores only well-formed thousands separators', () => {
  const e = structuredClone(nasa)
  e.sources[0].quote = '1224 and 1,234,567.80'
  const check = (text: string) => checkLine(e, { text, factIds: ['f0'] })
  check('1,224 and 1234567.80')
  for (const n of ['12,24', '122.4', '12240', '1225', '1234567.8', '123456780']) expect(() => check(n)).toThrow()
})

it('uses the cited volume year but never invents one from an identifier', () => {
  const e = structuredClone(nasa)
  const proof = { text: 'In 1969, the rocks were studied.', factIds: ['f0'], shot: { way: 'page' as const, citationId: 'q0', query: 'moon' } }
  checkLine(e, proof)
  expect(() => checkLine(e, { ...proof, text: 'In 1971, the rocks were studied.' })).toThrow()
  e.documents[0].name = 'Maintenance guide.pdf'
  expect(() => checkLine(e, proof)).toThrow()
})

it('uses only verified evidence without a key', async () => {
  vi.stubEnv('LLM_PROVIDER', 'mock')
  const sentences = await draftScript(nasa)
  expect(sentences).toHaveLength(8)
  for (const s of sentences.slice(0, -1)) {
    checkLine(nasa, s)
    const fact = nasa.facts.find(f => f.id === s.factIds[0])!
    if (s.shot?.way !== 'page') expect(s.text).toBe(fact.text)
    else {
      expect(fact.sourceIds).toContain(s.shot.citationId)
      expect(nasa.sources.map(q => q.quote)).not.toContain(s.text)
    }
  }
  const credit = sentences.at(-1)!
  checkLine(nasa, credit)
  expect(credit.text).toBe('We read all 4,824 pages across 4 volumes in a single request.')
  const changed = { ...nasa, reading: { ...nasa.reading, pages: 321 } }
  expect(() => checkLine(changed, credit)).toThrow()
  expect((await draftScript(changed)).at(-1)?.text).toContain('321 pages')
})

it('keeps the built-in single-finding sample offline and requires two findings for real projects', async () => {
  const short = { ...nasa, facts: nasa.facts.slice(0, 1) }
  await expect(draftScript(short)).rejects.toThrow('two verified findings')
  const sample = { ...short, reading: { ...short.reading, model: 'sample' } }
  await expect(draftScript(sample)).resolves.toHaveLength(4)
})

it('checks a short spoken opening and appends the reading record outside the model', async () => {
  vi.stubEnv('LLM_PROVIDER', 'subq')
  vi.stubEnv('FOLARIS_FAKE', undefined)
  vi.stubEnv('SUBQ_API_KEY', 'test-only')
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const reply = (value: unknown) => fetch.mockResolvedValueOnce(Response.json({
    choices: [{ message: { content: JSON.stringify(value) } }],
  }))
  const groups = [
    ['f1', 'How many clouds could a single mission photograph?', 'The 1963 mission returned more than 19,000 usable images of clouds in just 78 days.', 'Six years later, the system aimed to observe clouds around the world every day.'],
    ['f0', 'Could one rock challenge earlier estimates?', 'In 1969, the report dated the crystallization of those igneous rocks to between 3 and 4 billion years ago.', 'By 1971, the Genesis rock from Apollo 15 was estimated to be about 4.15 billion years old.'],
    ['f2', 'Could two rivals fly together in space?', 'The 1964 volume said space itself was described as a common challenge for humanity.', 'In 1971, participants discussed whether their equipment could work together on a joint American and Soviet mission.'],
  ].map(([id, hook, ...proof]) => ({
    id, hook, reason: 'A contrast across volumes.', picture: { way: 'generate', query: 'illustration' },
    proof: proof.map((text, i) => ({ text, citationId: nasa.facts.find(f => f.id === id)!.sourceIds[i] })),
  }))
  const pass = { supported: true, reason: 'Supported.' }
  const reviews = Array(9).fill(pass)
  reply({ groups })
  reply({ reviews })
  const lines = await draftScript(nasa)
  expect(lines[0].selectionReason).toBe(groups[0].reason)
  expect(lines[0].text).toBe(groups[0].hook)
  expect(lines.at(-1)?.text).toContain('a single request')
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch.mock.calls.at(-1)?.[1].body).not.toContain('4,824')
  const sent = JSON.parse(fetch.mock.calls[0][1].body)
  expect(JSON.parse(sent.messages[1].content).facts).toHaveLength(nasa.facts.length)
  reply({ groups })
  reply({ reviews: reviews.map((v, i) => i === 4 ? { supported: false, reason: 'Remove the time inference.' } : v) })
  reply({ edits: [{ index: 5, text: 'The 1969 system aimed to observe clouds worldwide every day.' }] })
  reply({ reviews: [pass, pass] })
  const fixed = await draftScript(nasa)
  expect(fixed[2]).toEqual({ ...lines[2], text: 'The 1969 system aimed to observe clouds worldwide every day.' })
  expect(fixed.slice(3)).toEqual(lines.slice(3))
  const payload = (n: number) => JSON.parse(JSON.parse(fetch.mock.calls.at(n)?.[1].body).messages[1].content)
  expect(payload(-2)).toMatchObject([{ index: 5, reason: 'Remove the time inference.', sentence: lines[2].text }])
  expect(payload(-1)[1].previous.sentence).toBe(fixed[2].text)
  expect(payload(1)[0].next.sentence).toBe(lines[1].text)
  expect(payload(1)[1].next.sentence).toBe(lines[3].text)
  expect(payload(1)[4].yearGap).toEqual({ from: '1963', to: '1969', years: 6, word: 'six' })
  for (const input of [payload(0), payload(-2)]) {
    expect(JSON.stringify(input)).not.toContain(nasa.facts[1].text)
  }
  expect(payload(-2)[0].facts[0].quotes).toHaveLength(1)
  expect(payload(1)[3].previous).toBeUndefined()
  const unsupported = structuredClone(groups)
  unsupported[0].proof[0].text = 'In 1963, scientists counted the images.'
  reply({ groups: unsupported })
  reply({ edits: [{ index: 1, text: lines[1].text }] })
  reply({ reviews })
  expect(await draftScript(nasa)).toEqual(lines)
  expect(payload(-2)[0].facts[0].quotes).toHaveLength(1)
  expect(payload(-2)[0].reason).toContain('speaker role')
  expect(payload(-1)[3].sentence).toBe(lines[1].text)
  reply({ groups: groups.slice(0, 2) })
  reply({ reviews: reviews.slice(0, 6) })
  const pair = await draftScript({ ...nasa, facts: nasa.facts.slice(0, 2) })
  expect(pair).toHaveLength(6)
  expect(pair.filter(s => s.shot?.way === 'page')).toHaveLength(4)
  reply({ groups: [{ ...groups[0], hook: 'In 1963, clouds changed.' }, ...groups.slice(1)] })
  reply({ reviews })
  reply({ edits: [{ index: 1, text: groups[0].hook }] })
  reply({ reviews: [pass] })
  expect(await draftScript(nasa)).toEqual(lines)
  expect(payload(-2)).toMatchObject([{ hook: true, index: 1, allowedNumbers: ['78', '19000', '1963', '1969'] }])
  expect(payload(-1)[0].facts[0].quotes[0]).toMatchObject({ title: 'Astronautics and Aeronautics, 1963', year: '1963' })
  const fail = { supported: false, reason: 'Unverified.' }
  reply({ groups })
  reply({ reviews: reviews.map((v, i) => i === 0 || i === 4 ? fail : v) })
  for (let i = 0; i < 3; i++) {
    reply({ edits: [{ index: 1, text: 'In 1963, it was cloudy.' }, { index: 5, text: 'The system worked.' }] })
    reply({ reviews: [fail, fail, pass] })
  }
  reply({ reviews: Array(6).fill(pass) })
  const partial = await draftScript(nasa)
  expect(partial.map(s => s.text)).toEqual([groups[1].hook, ...[3, 4, 1, 5, 6, 7].map(i => lines[i].text)])
  reply({ groups })
  reply({ reviews: reviews.map((v, i) => i === 4 ? fail : v) })
  for (let i = 0; i < 3; i++) {
    reply({ edits: [{ index: 5, text: 'The system worked.' }] })
    reply({ reviews: [fail, pass] })
  }
  reply({ reviews: [pass] })
  reply({ reviews: Array(7).fill(pass) })
  const restored = await draftScript(nasa, undefined, undefined, fixed)
  expect(restored).toEqual(fixed)
  expect(payload(-2)).toMatchObject([{ sentence: fixed[2].text, citationId: 'q3' }])
  vi.stubEnv('LLM_PROVIDER', 'openrouter')
  vi.stubEnv('OPENROUTER_API_KEY', 'test-only')
  reply({ reviews: [pass] })
  await verifyWriting(nasa, [lines[0]])
  expect(fetch.mock.calls.at(-1)?.[0]).toBe('https://api.subq.ai/v1/chat/completions')
})

it('checks audible volume dates, computed gaps and consecutive openings even when the reviewer accepts them', async () => {
  vi.stubEnv('LLM_PROVIDER', 'subq')
  vi.stubEnv('FOLARIS_FAKE', undefined)
  vi.stubEnv('SUBQ_API_KEY', 'test-only')
  const e = structuredClone(nasa)
  e.sources[3].docId = 'AA1971'
  e.sources[3].quote = 'worldwide cloud-cover obser-\nvations'
  expect(support(e, ['f1'])[0].quotes[1].quote).toBe('worldwide cloud-cover observations')
  const hook = { factIds: ['f1'], text: 'Could a camera follow clouds around the world?' }
  const proof = (id: string, citationId: string, text: string) =>
    ({ factIds: [id], shot: { way: 'page' as const, citationId, query: citationId }, text })
  const first = proof('f1', 'q2', 'In 1963, the report mentioned cloud photographs.')
  const check = async (text: string, extra = false) => {
    const lines = [hook, first, proof('f1', 'q3', text)]
    if (extra) lines.push(proof('f0', 'q0', 'In 1969, a report dated the rocks.'))
    const reviews = lines.map(() => ({ supported: true, reason: 'OK' }))
    vi.stubGlobal('fetch', async () => Response.json({ choices: [{ message: { content: JSON.stringify({ reviews }) } }] }))
    return (await verifyWriting(e, lines, undefined, [hook])).map(f => f.sentence)
  }
  for (const start of ['Eight years later', '8 years later', 'By 1971']) {
    expect(await check(start + ', the goal was daily coverage.')).toEqual([])
  }
  for (const text of ['By 1971, one observer reported daily coverage.', 'Seven years later, the goal was daily coverage.', 'The goal was daily coverage.', 'The goal was daily coverage, in 1971.']) {
    expect(await check(text)).toEqual([text])
  }
  expect(await check('By 1971, the goal was daily coverage.', true)).toEqual(['In 1969, a report dated the rocks.'])
  e.sources[3].quote = 'was cooled by 0.56 K.'
  for (const text of ['In 1971, a heat probe cooled.', 'In 1971, an ion thruster cooled.', 'In 1971, the moon cooled.', 'In 1971, it cooled by 0.56 degrees.', 'The 1971 volume reported a drop of half.']) {
    expect(await check(text)).toEqual([text])
  }
  for (const text of ['Could suprathermal ion detectors follow clouds worldwide?', 'Could clouds be photographed?', 'Could a single camera follow all the clouds around the world?']) {
    hook.text = text
    expect(await check('By 1971, the goal was daily coverage.')).toEqual([text])
  }
})

it('rejects a pasted or dangling quotation before model verification', async () => {
  vi.stubEnv('LLM_PROVIDER', 'mock')
  const shot = { way: 'page' as const, query: 'clouds', citationId: 'q2' }
  for (const text of [nasa.sources[2].quote + '.', 'Which yielded more than 19,000 photos.', 'More than 19,000 usable cloud-cover photographs.']) {
    await expect(verifyWriting(nasa, [{ factIds: ['f1'], shot, text }])).rejects.toThrow()
  }
})

it('rejects an unrelated quote, missing finding or changed number', () => {
  const shot = { way: 'page' as const, query: 'moon', citationId: 'q1' }
  const line = { factIds: ['f0'], text: nasa.sources[1].quote, shot }
  expect(() => checkLine(nasa, line)).not.toThrow()
  expect(() => checkLine(nasa, { ...line, text: 'Age 4.16 billion years' })).toThrow()
  expect(() => checkLine(nasa, { ...line, factIds: ['missing'] })).toThrow()
  expect(() => checkLine(nasa, { ...line, factIds: ['f1'] })).toThrow()
})

it.each([
  ['A report described a change in a crater.', 'By 1971, a scientist said this proved the moon was still actively quaking.',
    'One account suggested the moon was still quaking.', 'A crater changed.', 'In 1971 I think this proves the moon is still quaking.'],
  ['An electric engine ran in space in 1964.', 'By 1970 that thruster failed.',
    'A separate report described a thruster failure.', 'An engine ran in space in 1964.', 'In 1970 a thruster failed.'],
])('checks the implied link after %s and checks the repair in context', async (first, second, fixed, a, b) => {
  vi.stubEnv('LLM_PROVIDER', 'subq')
  vi.stubEnv('FOLARIS_FAKE', undefined)
  vi.stubEnv('SUBQ_API_KEY', 'test-only')
  const ids = nasa.facts.find(f => f.id === 'f1')!.sourceIds
  const evidence = { ...nasa, sources: nasa.sources.map(q => ({
    ...q, quote: [a, b][ids.indexOf(q.id)] ?? q.quote,
  })) }
  const lines = [first, second].map((text, i) => ({
    text, factIds: ['f1'], shot: { way: 'page' as const, citationId: ids[i], query: ids[i] },
  }))
  const fetch = vi.fn(async (_, init) => {
    const { messages } = JSON.parse(init.body)
    const items = JSON.parse(messages[1].content)
    const item = items.at(-1)
    let result
    if (item.reason) {
      expect(item.reason).toContain('Unsupported link')
      result = { edits: [{ index: 2, text: fixed }] }
    } else {
      expect(messages[0].content).toContain('identity')
      expect(item.previous).toMatchObject({ sentence: first, quotes: [{ id: ids[0], quote: a }] })
      expect(item.citationId).toBe(ids[1])
      result = { reviews: items.map(({ sentence }: { sentence: string }) =>
        sentence === second ? { supported: false, reason: 'Unsupported link' } : { supported: true, reason: 'OK' }) }
    }
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] })
  })
  vi.stubGlobal('fetch', fetch)
  expect(await verifyWriting(evidence, lines)).toEqual([])
  expect(lines[1].text).toBe(fixed)
  expect(fetch).toHaveBeenCalledTimes(3)
})

it('retries a truncated review once with the identical input and fails closed', async () => {
  vi.stubEnv('LLM_PROVIDER', 'subq')
  vi.stubEnv('FOLARIS_FAKE', undefined)
  vi.stubEnv('SUBQ_API_KEY', 'test-only')
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"reviews":[' } }] }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"reviews":[]}' } }] }))
  vi.stubGlobal('fetch', fetch)
  await expect(verifyWriting(nasa, [{ factIds: ['f1'], text: 'A cloud appeared.' }])).rejects.toThrow('incomplete review')
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch.mock.calls[0][1].body).toBe(fetch.mock.calls[1][1].body)
})

it('accepts a complete retry but never retries billing or HTTP errors', async () => {
  vi.stubEnv('LLM_PROVIDER', 'subq')
  vi.stubEnv('FOLARIS_FAKE', undefined)
  vi.stubEnv('SUBQ_API_KEY', 'test-only')
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'length' }] }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: {
      content: JSON.stringify({ reviews: [{ supported: true, reason: 'Supported.' }] }),
    } }] }))
    .mockResolvedValueOnce(Response.json({ cost: 1 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
  vi.stubGlobal('fetch', fetch)
  const verify = () => verifyWriting(nasa, [{ factIds: ['f1'], text: 'A cloud appeared.' }])
  expect(await verify()).toEqual([])
  await expect(verify()).rejects.toMatchObject({ code: 'billing' })
  await expect(verify()).rejects.toMatchObject({ code: 'request_failed' })
  expect(fetch).toHaveBeenCalledTimes(4)
})

it('checks hook structure and spelled-out durations offline', async () => {
  vi.stubEnv('LLM_PROVIDER', 'mock')
  for (const text of ['By 1963, how many clouds were visible?', 'One flight succeeded, then failed.', 'Clouds? How many?', 'Did it last six months?']) {
    const lines = [{ factIds: ['f1'], text }]
    await expect(verifyWriting(nasa, lines, undefined, lines)).rejects.toMatchObject({ code: 'bad_evidence' })
  }
})
