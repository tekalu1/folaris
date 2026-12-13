import { describe, expect, it } from 'vitest'
import type { ArtifactSet, DocumentEvidence } from '../../shared/types'
import { countScene } from '../../video/count-layout'
import { normalizeBeatSpec } from './compose'
import { scenesToRemake } from './remake'

const meta = { version: 1, hash: 'h', inputs: {}, producedBy: { tool: 'test', at: '2026-12-01T00:00:00Z' } }
const documents = [1963, 1964].map((year, i) => ({
  docId: `d${i}`, attachmentId: `a${i}`, name: `Astronautics_and_Aeronautics_${year}.pdf`, hash: `h${i}`, pageCount: 600, extractorVersion: 'x',
}))
const reading: DocumentEvidence['reading'] = {
  status: 'verified', requests: 1, successes: 1, reused: false, version: 'v1', question: 'q', model: 'm', promptVersion: 'p',
  startedAt: '2026-12-01T00:00:00Z', elapsedMs: 1, inputTokens: 900_000, pages: 1200,
}

/** One "1 request" scene, its picture drawn from `drawnFrom`, and the research as it is now. */
function video(now: DocumentEvidence['reading'], drawnFrom: DocumentEvidence['reading'], more: Record<string, unknown> = {}): ArtifactSet {
  // `count` is not an `AssetWay` yet, so saving the row drops it (`shared/pictures.ts`); put it back as it will be kept.
  const spec = { ...normalizeBeatSpec({ id: 'b1', kind: 'main', narration: '', asset: { query: 'q' } }), asset: { query: 'q', way: 'count' } as never }
  const count = countScene({ documents, reading: drawnFrom }, 'assets/count-b1.png')!
  return {
    beats: { ...meta, kind: 'beats', body: { beats: [spec] } },
    assets: { ...meta, kind: 'assets', body: { items: { b1: { file: count.file, source: 'generated', mediaType: 'image', status: 'ready', queryUsed: 'q', count, ...more } } } },
    research: { ...meta, kind: 'research', body: { evidence: { documents, reading: now, sources: [], facts: [] } } },
  } as unknown as ArtifactSet
}

describe('the "1 request" scene is drawn again', () => {
  it('not while it shows the reading', () => {
    expect(scenesToRemake(video(reading, reading))).toEqual([])
  })

  it('when the documents were read again and the numbers changed', () => {
    expect(scenesToRemake(video({ ...reading, inputTokens: 950_000 }, reading))).toEqual([{ beatId: 'b1', picture: true, voice: false, why: ['picture'] }])
  })

  it('when its picture carries no numbers (an uploaded or older picture)', () => {
    expect(scenesToRemake(video(reading, reading, { count: undefined }))).toEqual([{ beatId: 'b1', picture: true, voice: false, why: ['picture'] }])
  })

  it('but not over a picture the user chose', () => {
    expect(scenesToRemake(video({ ...reading, inputTokens: 950_000 }, reading, { selectedByUser: true }))).toEqual([])
  })
})
