import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import type { ChatEvent, MarkTarget } from '../../shared/types'
import { nasa } from '../providers/llm/nasa.test-data'

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'docs-script-'))
vi.stubEnv('FOLARIS_DATA_DIR', dir)
vi.stubEnv('LLM_PROVIDER', 'mock')
vi.stubEnv('SUBQ_API_KEY', undefined)
const { documentTurn } = await import('./documents')
const { createProjectDir, readArtifact, saveArtifact } = await import('../artifacts/store')
const { setBrief, splitBeats } = await import('../tools/index')
const { undo } = await import('../history/record')

afterAll(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await fs.rm(dir, { recursive: true, force: true })
})

it('writes, edits, splits, revises and undoes using only the saved evidence', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const projectId = 'docs-story'
  const ctx = { projectId, userId: 'local', tool: 'document_script' }
  await createProjectDir(projectId)
  await setBrief(ctx, { theme: 'Unrelated claim about Jupiter', targetSec: 60 })
  const research = await saveArtifact(projectId, {
    kind: 'research', producedBy: { tool: 'test' },
    body: { evidence: nasa, queries: [], sources: [], facts: [] },
  })
  async function turn(message: string, target?: MarkTarget) {
    const events: ChatEvent[] = []
    await documentTurn(ctx, message, target ? [{ n: 1, comment: message, label: '', target }] : [], event => events.push(event))
    expect(events.at(-1)).toMatchObject({ type: 'assistant' })
    expect(events[0]).toMatchObject({ type: 'tool', status: 'running' })
  }
  await turn('Write the script')
  const script = (await readArtifact(projectId, 'script'))!.body
  expect(JSON.stringify(script)).not.toContain('Jupiter')
  expect(script.sentences[0]).toMatchObject({ selectionReason: 'Offline preview in source order.' })
  const s = script.sentences[1]
  await turn('Make this a question', { kind: 'item', doc: 'script', itemId: s.id })
  expect((await readArtifact(projectId, 'script'))!.body.sentences[0]).toEqual(script.sentences[0])
  await splitBeats(ctx)
  const scenes = async () => (await readArtifact(projectId, 'beats'))!.body.beats
  const beats = await scenes()
  const closing = beats.at(-1)!
  expect(closing.asset.way).toBe('count')
  expect(closing.narration).toContain('4,824 pages')
  await turn('Hold longer', { kind: 'scene', scene: beats.length, beatId: closing.id })
  expect((await scenes()).at(-1)).toMatchObject({ narration: closing.narration, holdSec: 8 })
  await undo(projectId, ctx)
  expect((await scenes()).at(-1)?.holdSec).toBeUndefined()
  expect(closing.direction).toContain('4824 pages | 1 request')
  expect(beats[1].narration).toBe(s.text.slice(0, -1) + '?')
  expect(beats.filter(b => b.asset.way === 'page').map(b => b.asset.citationId)).toEqual(nasa.sources.map(q => q.id))
  fetch.mockClear()
  await turn('Hold longer', { kind: 'scene', scene: 2, beatId: beats[1].id })
  expect((await scenes())[1]).toMatchObject({ factIds: s.factIds, sentenceId: s.id, asset: beats[1].asset, holdSec: 8 })
  expect(fetch).not.toHaveBeenCalled()
  await undo(projectId, ctx)
  expect((await scenes())[1].holdSec).toBeUndefined()
  // Exercise the real HTTP adapter with an in-memory transport. No network or key.
  vi.stubEnv('LLM_PROVIDER', 'subq')
  vi.stubEnv('FOLARIS_FAKE', undefined)
  vi.stubEnv('SUBQ_API_KEY', 'test-only')
  const answer = (value: unknown) => fetch.mockResolvedValueOnce(Response.json({
    choices: [{ message: { content: JSON.stringify(value) } }],
  }))
  const target = { kind: 'scene' as const, scene: 2, beatId: beats[1].id }
  const edit = (text: string) => answer({ edits: [{ id: target.beatId, text }] })
  fetch.mockClear()
  edit('Lunar rocks were found on Jupiter.')
  const reject = { reviews: [{ supported: false, reason: 'Jupiter is absent.' }] }
  answer(reject)
  for (let i = 0; i < 3; i++) {
    answer({ edits: [{ index: 1, text: 'The rocks were from Jupiter.' }] })
    answer(reject)
  }
  const events: ChatEvent[] = []
  await documentTurn(ctx, 'Revise', [{ n: 1, comment: '', label: '', target }], event => events.push(event))
  expect(events.at(-1)).toMatchObject({ type: 'error', text: expect.stringContaining('Jupiter is absent.') })
  expect(fetch).toHaveBeenCalledTimes(8)
  expect((await scenes())[1].narration).toBe(beats[1].narration)
  const dated = 'The 1969 volume puts the crystallization of the rocks between 3 and 4 billion years ago.'
  // A wording request: the length and loudness a model copies from the reply's shape are not used,
  // or the scene would stop before its new voice ends.
  answer({ edits: [{ id: target.beatId, text: dated, holdSec: 4, voiceGainDb: 0 }] })
  answer({ reviews: [{ supported: true, reason: 'Supported.' }] })
  await turn('Make this sentence sound natural when spoken', target)
  const requestBody = JSON.parse(fetch.mock.calls.at(-1)![1].body)
  expect(JSON.parse(requestBody.messages[1].content)[0]).toMatchObject({
    previous: { sentence: beats[0].narration }, next: { sentence: beats[2].narration },
  })
  expect((await scenes())[1]).toMatchObject({ narration: dated, factIds: s.factIds, asset: beats[1].asset })
  expect((await scenes())[1].holdSec).toBeUndefined()
  expect((await scenes())[1].voiceGainDb).toBeUndefined()
  fetch.mockClear()
  answer({ edits: [{ id: target.beatId, holdSec: 7 }] })
  await turn('Hold seven seconds', target)
  expect(fetch).toHaveBeenCalledTimes(1)
  const [url, request] = fetch.mock.calls[0]
  expect(url).toBe('https://api.subq.ai/v1/chat/completions')
  expect(JSON.parse(request.body)).toMatchObject({ model: 'subq-savant-1.4', reasoning_effort: 'low' })
  expect(request.body).not.toContain('Jupiter')
  expect(request.body).not.toContain('cloud-cover')
  expect(await readArtifact(projectId, 'research')).toEqual(research)
})
