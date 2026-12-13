import { describe, expect, it } from 'vitest'
import { mergePreviewBeats } from './preview'
import { backgroundSegments } from '../../../shared/backgrounds'
import { composeBeats, normalizeBeatSpec } from '../../../server/artifacts/compose'
import type { ArtifactSet, AssetsBody, AudioBody, Beat } from '../types'

describe('a video of cited pages', () => {
  const pageOf = (id: string, year: number) => ({
    file: `assets/page-${id}.jpg`, width: 2400, height: 3100, tag: `Report ${year} · p. 4`,
    marks: [{ x: 0.1, y: 0.4, width: 0.7, height: 0.013, ink: `assets/page-${id}.ink.png` }],
  })
  const lines = [
    ['b0', 'Could the reports say the same thing twice?', 'f0', 1965],
    ['b1', 'In 1963, the surface was called dry.', 'f1', 1963],
    ['b2', 'By 1971, the same surface was called wet.', 'f1', 1971],
    ['b3', 'The reports kept the same count.', 'f2', 1969],
  ] as const
  const specs = lines.map(([id, narration, fact]) => normalizeBeatSpec({ id, narration, factIds: [fact], asset: { query: 'q', way: 'page', citationId: id } as never }))
  const count = { file: 'assets/count-b4.png', pages: 4824, tokens: 3_733_616, estimated: false, requests: 1, tag: 'Report 1963–1971 · 9 PDFs' }
  const all = [...specs, normalizeBeatSpec({ id: 'b4', narration: 'One request read them all.', factIds: ['f2'], asset: { query: 'q', way: 'count' } as never })]
  const assets: AssetsBody = { items: {
    ...Object.fromEntries(lines.map(([id, , , year]) => [id, { file: pageOf(id, year).file, source: 'page', citationId: id, status: 'ready', queryUsed: 'q', page: pageOf(id, year) }])),
    b4: { file: count.file, source: 'generated', mediaType: 'image', status: 'ready', queryUsed: 'q', count },
  } } as never
  const audio: AudioBody = { items: Object.fromEntries(all.map(s => [s.id, { file: `audio/${s.id}.wav`, durationSec: 3, provider: 'mock', hash: 'h' }])) } as never
  const exported = (beats = all, items = assets) => composeBeats({
    brief: { body: { theme: 't', targetSec: 30, voice: { provider: 'mock', speed: 1 }, title: '' } },
    beats: { body: { beats } }, assets: { body: items }, audio: { body: audio },
  } as unknown as ArtifactSet)
  const drawn = (beats: readonly Beat[]) => beats.map(b => ({ page: b.asset.page, count: b.asset.count, versus: b.asset.versus, hook: b.asset.hook }))

  it('stages the opening, the contrast and the plates as the export does', () => {
    const preview = mergePreviewBeats(all, assets, audio)
    expect(drawn(preview)).toEqual(drawn(exported()))
    expect(preview[0]!.asset.hook?.text).toBe('Could the reports say the same thing twice?')
    expect(preview.map(b => b.asset.versus?.side)).toEqual([undefined, 0, 1, undefined, undefined])
    expect(preview[4]!.asset.count).toEqual(count)
  })

  it('drops a page once the picture is no longer it', () => {
    const changed = { items: { ...assets.items, b2: { ...assets.items.b2!, file: 'assets/other.jpg' } } } as AssetsBody
    const preview = mergePreviewBeats(all, changed, audio)
    expect(preview[2]!.asset.page).toBeUndefined()
    expect(preview[1]!.asset.versus).toBeUndefined()
    expect(drawn(preview)).toEqual(drawn(exported(all, changed)))
  })

  it('leaves a video without cited pages as it was', () => {
    const plain = ['a', 'b'].map(id => normalizeBeatSpec({ id, narration: 'A plain line.', factIds: ['f'] }))
    const items: AssetsBody = { items: { a: { file: 'assets/a.jpg', source: 'web', status: 'ready', queryUsed: '' }, b: { file: 'assets/b.jpg', source: 'web', status: 'ready', queryUsed: '' } } }
    for (const beat of mergePreviewBeats(plain, items, audio)) {
      expect(Object.keys(beat.asset).filter(k => ['page', 'count', 'versus', 'hook'].includes(k))).toEqual([])
    }
  })
})

describe('preview background identity', () => {
  const specs = ['a', 'b'].map(id => normalizeBeatSpec({ id, narration: 'Same background.' }))
  const assets: AssetsBody = { items: Object.fromEntries(specs.map(b => [b.id, {
    file: `assets/${b.id}.jpg`, source: 'web', status: 'ready', queryUsed: '',
  }])) }
  const resolved = mergePreviewBeats(specs, assets).map(b => ({ ...b, asset: { ...b.asset, contentHash: 'same-bytes' } }))

  it('keeps duplicate downloads in one background across caption edits and reordering', () => {
    expect(backgroundSegments(mergePreviewBeats(specs, assets))).toHaveLength(2)
    const edited = [...specs].reverse().map(b => ({ ...b, narration: 'Editing.' }))
    const preview = mergePreviewBeats(edited, assets, undefined, resolved)
    expect(backgroundSegments(preview)).toHaveLength(1)
    expect(preview.map(b => b.id)).toEqual(['b', 'a'])
    expect(preview[0].narration).toBe('Editing.')
  })

  it('does not reuse identity when a scene gets a different file or media type', () => {
    for (const patch of [{ file: 'assets/new.jpg' }, { mediaType: 'video' as const }, { status: 'error' as const }]) {
      const changed: AssetsBody = { items: { ...assets.items, b: { ...assets.items.b, ...patch } } }
      expect(backgroundSegments(mergePreviewBeats(specs, changed, undefined, resolved))).toHaveLength(2)
    }
    const refreshed: Beat[] = resolved.map(b => ({ ...b, asset: { ...b.asset, contentHash: b.id } }))
    expect(backgroundSegments(mergePreviewBeats(specs, assets, undefined, refreshed))).toHaveLength(2)
  })
})
