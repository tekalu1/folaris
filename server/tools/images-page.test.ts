import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import type { RenderPage } from '../../shared/docs-contract'
import type { DocumentEvidence } from '../../shared/types'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'docs-page-tool-'))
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
const { usePageRenderer } = await import('../providers/image/page')
const { pageOf } = await import('../../video/page-layout')
const { projectFile } = await import('../lib/paths')

afterEach(() => usePageRenderer(undefined))
afterAll(async () => {
  const { whenVoiceTidyIdle } = await import('../artifacts/voice-format')
  await whenVoiceTidyIdle()
  await fs.rm(dataDir, { recursive: true, force: true })
})

const docId = crypto.randomUUID()
const attachmentId = crypto.randomUUID()

/** Two verified quotes on two pages of one uploaded PDF. */
const evidence = {
  documents: [{ docId, attachmentId, name: 'Astronautics and Aeronautics 1971.pdf', hash: 'h', pageCount: 400, extractorVersion: 'x' }],
  reading: { status: 'verified', requests: 1, successes: 1, reused: false },
  sources: [
    { id: 'c1', docId, page: 256, quote: 'marked its 1000th working day', verified: true, start: 0, end: 29, pageHash: 'p', boxes: [{ x: 0.1, y: 0.3, width: 0.7, height: 0.02 }, { x: 0.1, y: 0.33, width: 0.4, height: 0.02 }] },
    { id: 'c2', docId, page: 11, quote: '20 times more UV information', verified: true, start: 0, end: 28, pageHash: 'p', boxes: [{ x: 0.2, y: 0.6, width: 0.5, height: 0.02 }] },
  ],
  facts: [],
} as unknown as DocumentEvidence

/** A stand-in for the pdf worker: a white page with dark bars for lines of text. */
function fakeRenderer(calls: Parameters<RenderPage>[0][]): RenderPage {
  return async (input) => {
    calls.push(input)
    const width = 600
    const height = 800
    const bars = Array.from({ length: 30 }, (_, i) => ({
      input: { create: { width: 480, height: 10, channels: 3 as const, background: '#111111' } },
      left: 60, top: 40 + i * 24,
    }))
    await sharp({ create: { width, height, channels: 3, background: '#ffffff' } }).composite(bars).png().toFile(input.outPath)
    return { path: input.outPath, width, height }
  }
}

let seq = 0
async function project(citationId = 'c1') {
  const ctx = { projectId: `p-page-${++seq}` }
  await createProjectDir(ctx.projectId)
  await setBrief(ctx, { theme: 'A satellite that outlived its design', targetSec: 30 })
  await saveArtifact(ctx.projectId, { kind: 'research', producedBy: { tool: 'test' }, body: { queries: [], sources: [], facts: [], evidence } })
  const beats = [
    { id: 'b1', kind: 'main' as const, narration: 'It kept working for a thousand days.', asset: { query: 'the cited page', way: 'page' as const, citationId } },
    { id: 'b2', kind: 'main' as const, narration: 'Nobody had planned for that.', asset: { query: 'a satellite in orbit' } },
  ].map(b => normalizeBeatSpec(b))
  await saveArtifact(ctx.projectId, { kind: 'beats', producedBy: { tool: 'test' }, body: { beats } })
  return { ctx, page: beats[0]!, other: beats[1]! }
}

describe('generate_image with a page scene', () => {
  it('draws the cited page with its marks and tag, and the other scenes as usual', async () => {
    const calls: Parameters<RenderPage>[0][] = []
    usePageRenderer(fakeRenderer(calls))
    const { ctx, page, other } = await project()

    const result = await generateImage(ctx, {})
    expect(result.done).toBe(2)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.page).toBe(256)
    expect(calls[0]!.pdfPath).toBe(projectFile(ctx.projectId, 'documents/' + docId + '/original.pdf'))

    const items = (await readArtifact(ctx.projectId, 'assets'))!.body.items
    const item = items[page.id]!
    expect(item).toMatchObject({ source: 'page', citationId: 'c1', status: 'ready', credit: 'Astronautics and Aeronautics 1971 · p. 256' })
    const scene = pageOf(item)!
    expect(scene.file).toBe(item.file)
    expect(scene.marks).toHaveLength(2)
    expect(scene.tag).toBe('Astronautics and Aeronautics 1971 · p. 256')
    // The page and its strips are in the project; the renderer's own image is not kept.
    const assets = await fs.readdir(projectFile(ctx.projectId, 'assets'))
    for (const file of [scene.file, ...scene.marks.map(m => m.ink)]) expect(assets).toContain(path.basename(file))
    expect(assets.some(name => name.endsWith('.render.png'))).toBe(false)

    expect(items[other.id]).toMatchObject({ source: 'generated', status: 'ready' })
  })

  it('does not draw the page again until its quote changes', async () => {
    const calls: Parameters<RenderPage>[0][] = []
    usePageRenderer(fakeRenderer(calls))
    const { ctx, page, other } = await project()
    await generateImage(ctx, {})
    expect(calls).toHaveLength(1)

    const again = await generateImage(ctx, {})
    expect(again.summary).toBe('2 images up to date')
    expect(calls).toHaveLength(1)

    // Simulate a new verified script. Manual scene edits keep the original citation locked.
    await saveArtifact(ctx.projectId, { kind: 'beats', producedBy: { tool: 'test' }, body: {
      beats: [{ ...page, asset: { ...page.asset, citationId: 'c2' } }, other],
    } })
    const redrawn = await generateImage(ctx, {})
    expect(redrawn.done).toBe(1)
    expect(calls.map(c => c.page)).toEqual([256, 11])
    const item = (await readArtifact(ctx.projectId, 'assets'))!.body.items[page.id]!
    expect(item).toMatchObject({ source: 'page', citationId: 'c2', credit: 'Astronautics and Aeronautics 1971 · p. 11' })
  })

  it('stands nothing else in for the page when the renderer or the quote is missing', async () => {
    const { ctx, page } = await project()
    await expect(generateImage(ctx, {})).rejects.toMatchObject({ code: 'page_required' })

    usePageRenderer(fakeRenderer([]))
    const unknown = await project('c9')
    await expect(generateImage(unknown.ctx, {})).rejects.toMatchObject({ code: 'page_required' })
    // Nothing was drawn in its place.
    expect((await readArtifact(ctx.projectId, 'assets'))?.body.items[page.id]).toBeUndefined()
  })

  it('saves a page that fails to render as failed, and still makes the others', async () => {
    usePageRenderer(async () => { throw new Error('the PDF is gone') })
    const { ctx, page, other } = await project()
    const result = await generateImage(ctx, {})
    expect(result).toMatchObject({ done: 1, failed: 1 })
    const items = (await readArtifact(ctx.projectId, 'assets'))!.body.items
    expect(items[page.id]).toMatchObject({ status: 'error', source: 'none', citationId: 'c1' })
    expect(items[other.id]).toMatchObject({ status: 'ready' })
  })
})
