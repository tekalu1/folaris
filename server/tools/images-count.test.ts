import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { DocumentEvidence } from '../../shared/types'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'docs-count-tool-'))
process.env.FOLARIS_DATA_DIR = dataDir
// Never touch a paid API from the test suite, whatever .env says.
process.env.LLM_PROVIDER = 'mock'
process.env.IMAGE_PROVIDER = 'mock'
delete process.env.ANTHROPIC_API_KEY
delete process.env.GEMINI_API_KEY
delete process.env.OPENROUTER_API_KEY

const { createProjectDir, readArtifact, saveArtifact } = await import('../artifacts/store')
const { normalizeBeatSpec } = await import('../artifacts/compose')
const { generateImage, setBrief } = await import('./index')
const { countOf } = await import('../../video/count-layout')
const { projectFile } = await import('../lib/paths')

afterAll(async () => {
  const { whenVoiceTidyIdle } = await import('../artifacts/voice-format')
  await whenVoiceTidyIdle()
  await fs.rm(dataDir, { recursive: true, force: true })
})

const evidence: DocumentEvidence = {
  documents: [1963, 1964].map((year, i) => ({
    docId: `d${i}`, attachmentId: `a${i}`, name: `Astronautics_and_Aeronautics_${year}.pdf`, hash: `h${i}`, pageCount: 600, extractorVersion: 'x',
  })),
  reading: {
    status: 'verified', requests: 1, successes: 1, reused: false, version: 'v1', question: 'q', model: 'm', promptVersion: 'p',
    startedAt: '2026-12-01T00:00:00Z', elapsedMs: 1, inputTokens: 912_345, pages: 1200,
  },
  sources: [],
  facts: [],
}

let seq = 0
async function project(read: boolean) {
  const ctx = { projectId: `p-count-${++seq}` }
  await createProjectDir(ctx.projectId)
  await setBrief(ctx, { theme: 'Two years of a space programme', targetSec: 30 })
  if (read) await saveArtifact(ctx.projectId, { kind: 'research', producedBy: { tool: 'test' }, body: { queries: [], sources: [], facts: [], evidence } })
  const beats = [
    normalizeBeatSpec({ id: 'b1', kind: 'main', narration: 'All of it went in as one request.', asset: { query: 'how much was read', way: 'count' } }),
    normalizeBeatSpec({ id: 'b2', kind: 'main', narration: 'Nobody had planned for that.', asset: { query: 'a satellite in orbit' } }),
  ]
  await saveArtifact(ctx.projectId, { kind: 'beats', producedBy: { tool: 'test' }, body: { beats } })
  return ctx
}

describe('generate_image with a "1 request" scene', () => {
  it('draws the counts of the verified reading, and the other scenes as usual', async () => {
    const ctx = await project(true)
    const result = await generateImage(ctx, {})
    expect(result.done).toBe(2)
    const items = (await readArtifact(ctx.projectId, 'assets'))!.body.items
    const scene = countOf(items.b1)!
    expect(scene).toMatchObject({ pages: 1200, tokens: 912_345, estimated: false, requests: 1, tag: 'Astronautics and Aeronautics 1963–1964 · 2 PDFs' })
    expect(items.b1).toMatchObject({ file: scene.file, source: 'generated', status: 'ready' })
    expect(await fs.readdir(projectFile(ctx.projectId, 'assets'))).toContain(path.basename(scene.file))
    expect(items.b2).toMatchObject({ source: 'generated', status: 'ready' })
    expect(countOf(items.b2)).toBeUndefined()

    // Nothing changed, so nothing is drawn again.
    expect((await generateImage(ctx, {})).summary).toBe('2 images up to date')
  }, 30_000)

  it('stands nothing in for the counts before the documents are read', async () => {
    const ctx = await project(false)
    await expect(generateImage(ctx, {})).rejects.toMatchObject({ code: 'reading_required' })
    expect((await readArtifact(ctx.projectId, 'assets'))?.body.items.b1).toBeUndefined()
  })
})
