import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-research-additive-'))
process.env.FOLARIS_DATA_DIR = dataDir
// Never touch a paid API or a local CLI from the test suite, whatever .env says.
process.env.LLM_PROVIDER = 'mock'
process.env.IMAGE_PROVIDER = 'mock'
delete process.env.ANTHROPIC_API_KEY
delete process.env.OPENROUTER_API_KEY

const provider = vi.hoisted(() => ({
  run: undefined as undefined | (() => Promise<unknown>),
}))
// A research provider that is told how to end, with a model and connection to be recorded.
vi.mock('../providers/research/index', () => ({
  getResearch: () => ({
    name: 'openrouter',
    model: 'vendor/search-model',
    connection: { id: 'conn-1', name: 'OR', kind: 'openrouter' },
    run: () => provider.run!(),
  }),
}))

const { createProjectDir, readArtifact } = await import('../artifacts/store')
const { AppError } = await import('../lib/errors')
const { research, saveNotes, saveScript, setBrief, setResearch } = await import('./index')
const { mergeResearch } = await import('./research-merge')

afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true })
})

let seq = 0
async function project(): Promise<{ projectId: string }> {
  const projectId = `p-additive-${++seq}`
  await createProjectDir(projectId)
  const ctx = { projectId }
  await setBrief(ctx, { theme: 'Raw chicken risks', targetSec: 30 })
  return ctx
}

const FAILED = new AppError('model_unavailable', 'Model failed.', 502)
const src = (id: string, url: string) => ({ id, url, title: id, domain: 'example.org', fetchedAt: '2026-01-01T00:00:00.000Z', excerpt: '' })
const GOOD = {
  queries: ['q'],
  sources: [src('src1', 'https://example.org/a')],
  facts: [{ id: 'f1', text: 'Verified.', sourceIds: ['src1'] }],
}
const SECOND = {
  queries: ['q2'],
  // The same page again (with a tracking tail), and a new one.
  sources: [src('src1', 'https://example.org/a#top'), src('src2', 'https://example.org/b')],
  facts: [
    { id: 'f1', text: 'Verified', sourceIds: ['src1'] },
    { id: 'f2', text: 'Unverified story.', sourceIds: ['src2'], unverified: true, unverifiedReason: 'Missing from source.' },
  ],
  warnings: ['Search unused.'],
}

async function logLines(projectId: string): Promise<Record<string, unknown>[]> {
  const raw = await fs.readFile(path.join(dataDir, 'projects', projectId, 'events.jsonl'), 'utf8')
  return raw.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
}

beforeEach(() => {
  provider.run = async () => GOOD
})

describe('the tool log names the model and connection research ran on', () => {
  it('on a run that worked', async () => {
    const ctx = await project()
    await research(ctx, {})
    const line = (await logLines(ctx.projectId)).find((l) => l.tool === 'research')!
    expect(line).toMatchObject({ model: 'vendor/search-model', connection: { id: 'conn-1', name: 'OR', kind: 'openrouter' } })
    expect(line.error).toBeUndefined()
  })

  it('and on a run that failed, together with the cause', async () => {
    const ctx = await project()
    provider.run = async () => { throw FAILED }
    await expect(research(ctx, {})).rejects.toMatchObject({ code: 'model_unavailable' })
    const line = (await logLines(ctx.projectId)).find((l) => l.tool === 'research')!
    expect(line).toMatchObject({ error: 'model_unavailable', model: 'vendor/search-model', connection: { id: 'conn-1' } })
  })
})

describe('research adds to the memo', () => {
  it('a second run keeps the first facts, merges the same page and the same fact, and keeps unconfirmed ones with their reason', async () => {
    const ctx = await project()
    await research(ctx, {})
    provider.run = async () => SECOND
    const result = await research(ctx, {})
    expect(result).toMatchObject({ ok: true, facts: 2, sources: 2, unverified: 1, added: { facts: 2, unverified: 1 } })
    const memo = (await readArtifact(ctx.projectId, 'research'))!.body
    expect(memo.sources.map((s) => s.url)).toEqual(['https://example.org/a', 'https://example.org/b'])
    expect(memo.facts).toHaveLength(2)
    expect(memo.facts[0]).toMatchObject({ id: 'f1', text: 'Verified.', sourceIds: ['src1'] })
    expect(memo.facts[0].unverified).toBeUndefined()
    expect(memo.facts[1]).toMatchObject({ id: 'f2', unverified: true, unverifiedReason: 'Missing from source.', sourceIds: ['src2'] })
    expect(memo.queries).toEqual(['q', 'q2'])
    expect(memo.warnings).toEqual(['Search unused.'])
  })

  it('a run that brings only unconfirmed facts (or none) is returned, not an error', async () => {
    const ctx = await project()
    provider.run = async () => ({ queries: ['q'], sources: [], facts: [{ id: 'f1', text: 'Unsupported.', sourceIds: [], unverified: true, unverifiedReason: 'Missing quote.' }], warnings: ['Search unused.'] })
    const result = await research(ctx, {})
    expect(result).toMatchObject({ ok: true, facts: 1, unverified: 1 })
    expect(result.warnings).toEqual(['Search unused.'])
    provider.run = async () => ({ queries: ['q'], sources: [], facts: [], warnings: ['No facts.'] })
    expect(await research(ctx, {})).toMatchObject({ ok: true, facts: 1 })
  })

  it('a failed run changes nothing', async () => {
    const ctx = await project()
    await research(ctx, {})
    provider.run = async () => { throw FAILED }
    await expect(research(ctx, {})).rejects.toMatchObject({ code: 'model_unavailable' })
    expect((await readArtifact(ctx.projectId, 'research'))!.body.facts).toHaveLength(1)
  })

  it('a fact found again and confirmed loses its unconfirmed mark', () => {
    const base = { queries: [], sources: [], facts: [{ id: 'f1', text: 'A  is.', sourceIds: [], unverified: true, unverifiedReason: 'x' }] }
    const merged = mergeResearch(base, { queries: [], sources: [], facts: [{ id: 'f9', text: 'A is', sourceIds: [] }] })
    expect(merged.facts).toEqual([{ id: 'f1', text: 'A  is.', sourceIds: [] }])
  })
})

describe('save_notes adds to the memo', () => {
  it('keeps what research found, says the same thing once, and can mark a note unconfirmed with a reason', async () => {
    const ctx = await project()
    await research(ctx, {})
    const result = await saveNotes(ctx, {
      notes: [
        { text: 'Verified', url: 'https://example.org/c' },
        { text: 'New story.', unverified: 'Unread' },
        { text: 'New story.' },
      ],
    })
    expect(result).toMatchObject({ ok: true, facts: 2, sources: 2 })
    const memo = (await readArtifact(ctx.projectId, 'research'))!.body
    expect(memo.facts[0]).toMatchObject({ id: 'f1', sourceIds: ['src1', 'src2'] })
    expect(memo.facts[1]).toMatchObject({ id: 'f2', text: 'New story.', unverified: true, unverifiedReason: 'Unread' })
    expect((result.added as { duplicate?: boolean }[]).map((a) => !!a.duplicate)).toEqual([true, false, true])
  })

  it('writes a plain note as confirmed, and replace:true still starts the memo over', async () => {
    const ctx = await project()
    await saveNotes(ctx, { notes: [{ text: 'Note.' }] })
    expect((await readArtifact(ctx.projectId, 'research'))!.body.facts[0].unverified).toBeUndefined()
    await saveNotes(ctx, { notes: [{ text: 'Other note.' }], replace: true })
    expect((await readArtifact(ctx.projectId, 'research'))!.body.facts.map((f) => f.text)).toEqual(['Other note.'])
  })
})

describe('by hand', () => {
  it('an edit that leaves an unconfirmed line alone keeps its mark and reason; rewriting the line clears it', async () => {
    const ctx = await project()
    provider.run = async () => SECOND
    await research(ctx, {})
    await setResearch(ctx, { facts: [{ id: 'f1' }, { id: 'f2' }] })
    expect((await readArtifact(ctx.projectId, 'research'))!.body.facts[1]).toMatchObject({ unverified: true, unverifiedReason: 'Missing from source.' })
    await setResearch(ctx, { facts: [{ id: 'f1' }, { id: 'f2', text: 'Rewritten.' }] })
    expect((await readArtifact(ctx.projectId, 'research'))!.body.facts[1].unverified).toBeUndefined()
  })

  it('a fact can be removed (the panel sends the list without it)', async () => {
    const ctx = await project()
    provider.run = async () => SECOND
    await research(ctx, {})
    await setResearch(ctx, { facts: [{ id: 'f1' }] })
    expect((await readArtifact(ctx.projectId, 'research'))!.body.facts.map((f) => f.id)).toEqual(['f1'])
  })

  it('a memo saved before the state existed loads as confirmed', async () => {
    const ctx = await project()
    await setResearch(ctx, { sources: [{ url: 'https://example.org/old' }], facts: [{ text: 'Old fact.', sourceIds: ['src1'] }] })
    const memo = (await readArtifact(ctx.projectId, 'research'))!.body
    expect(memo.facts[0].unverified).toBeUndefined()
    expect(memo.facts[0].unverifiedReason).toBeUndefined()
  })
})

describe('the script does not wait for research', () => {
  it('save_script works with no memo, with an empty one, and after a failed research run', async () => {
    const ctx = await project()
    provider.run = async () => { throw FAILED }
    await expect(research(ctx, {})).rejects.toMatchObject({ code: 'model_unavailable' })
    expect(await saveScript(ctx, { sentences: [{ text: 'First sentence.' }, { text: 'Second sentence.', factIds: ['f1'] }] })).toMatchObject({ ok: true })

    await setResearch(ctx, { facts: [], sources: [] })
    expect(await saveScript(ctx, { sentences: [{ text: 'Third sentence.' }] })).toMatchObject({ ok: true })
  })

  it('an unconfirmed fact can be cited by a sentence', async () => {
    const ctx = await project()
    provider.run = async () => SECOND
    await research(ctx, {})
    await saveScript(ctx, { sentences: [{ text: 'Unverified, Reportedly.', factIds: ['f2'] }] })
    const script = (await readArtifact(ctx.projectId, 'script'))!.body
    expect(script.sentences[0].factIds).toEqual(['f2'])
  })
})
