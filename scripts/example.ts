import { createHash, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import type { DocumentEvidence, DocumentPage, PageBox } from '../shared/types'

// Isolate the example before loading any provider or file store.
process.env.FOLARIS_DATA_DIR = resolve('data')
process.env.SUBQ_API_KEY = process.env.OPENROUTER_API_KEY = ''
process.env.LLM_PROVIDER = process.env.IMAGE_PROVIDER = process.env.TTS_PROVIDER = 'mock'
const { loadSettings } = await import('../server/settings')
const { createVideo } = await import('../server/projects/create')
const { LOCAL_USER } = await import('../server/local-user')
const { saveArtifact } = await import('../server/artifacts/store')
const { splitBeats } = await import('../server/tools/beats')
const { generateImage } = await import('../server/tools/images')
const { synthesize } = await import('../server/tools/audio')
const { render } = await import('../server/tools/render')
const { projectFile } = await import('../server/lib/paths')
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const { samplePages } = await import('../server/documents/fakes')
const { usePageRenderer } = await import('../server/providers/image/page')
const { estimateTokens } = await import('../server/documents/read')
const { closing } = await import('../server/providers/llm/documents')
const docId = randomUUID()
const box: PageBox = { x: 0.1, y: 0.265, width: 0.8, height: 0.075 }
const pages: DocumentPage[] = [
  'In May, the library extended Friday hours by two hours.',
  'Friday visits rose from 80 in April to 120 in May.',
].map((text, i) => ({
  docId, page: i + 1, pageHash: hash(text), text, status: 'text',
  spans: [{ start: 0, end: text.length, box }],
}))
const lines = pages.map(p => p.text)
const documents = [{
  docId, name: 'Library records', attachmentId: docId,
  hash: hash(lines.join('\n')), pageCount: pages.length, extractorVersion: 'fixture',
}]
usePageRenderer(samplePages(documents[0].name, lines))
const evidence: DocumentEvidence = {
  documents,
  reading: {
    version: hash(JSON.stringify(documents)), question: 'What changed on Fridays?',
    model: 'fixture', promptVersion: 'example', startedAt: '2026-06-01T00:00:00Z',
    elapsedMs: 0, inputTokens: null, estimatedTokens: estimateTokens([{ info: documents[0], pages }]),
    pages: pages.length, status: 'verified', requests: 1, successes: 1, reused: false,
  },
  sources: pages.map(({ docId, page, text, pageHash }, i) => ({
    id: 'c' + i, docId, page, quote: text, start: 0, end: text.length, boxes: [box], pageHash, verified: true,
  })),
  facts: [{
    id: 'f1', text: 'Friday visits rose by half as the library extended its hours.',
    sourceIds: ['c0', 'c1'], unverified: false,
    premises: [{sourceId: 'c0', supports: 'Longer hours'}, {sourceId: 'c1', supports: 'Visitor counts'}],
    reasoning: 'The increase of 40 is half the April count of 80.',
    exceptions: ['The records do not establish causation.'],
  }],
}
await loadSettings()
const { project } = await createVideo({ theme: 'Two extra hours at the library', kind: 'short', format: '9:16', targetSec: 60 }, LOCAL_USER)
const projectId = project.id
const ctx = { projectId }
const producedBy = { tool: 'manual' }
await saveArtifact(projectId, { kind: 'research', producedBy, body: { queries: [], sources: [], facts: evidence.facts, evidence } })
const sentences = [
  'Why did Friday visits rise by half?',
  'In May, the library stayed open two hours later on Fridays.',
  'Friday visits jumped from eighty to one hundred and twenty.',
  'Did longer hours cause it? The records alone cannot tell us.',
  closing(evidence),
].map((text, i) => ({
  id: 's' + i, text, factIds: i === 4 ? [] : ['f1'],
  shot: i === 1 || i === 2
    ? { way: 'page' as const, citationId: 'c' + (i - 1), query: 'Library records' }
    : { way: 'generate' as const, query: 'Library shelves' },
}))
await saveArtifact(projectId, { kind: 'script', producedBy, body: { sentences } })
console.log('Saved script', projectId)
if (process.argv.includes('--render')) {
  await splitBeats(ctx)
  await generateImage(ctx, { way: 'generate' })
  await synthesize(ctx, {})
  // xinema reads project audio, images and fonts through the same local routes as the editor.
  const { serve } = await import('@hono/node-server')
  const { fileRoutes } = await import('../server/routes/files')
  const { once } = await import('node:events')
  const server = serve({ fetch: fileRoutes.fetch, hostname: '127.0.0.1', port: Number(process.env.PORT || 0) })
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('No local media port')
    process.env.PORT = String(address.port)
    await render(ctx)
  } finally {
    server.close()
  }
  console.log(projectFile(projectId, 'out/video.mp4'))
}
