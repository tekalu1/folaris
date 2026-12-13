import { describe, expect, it } from 'vitest'
import type { Beat } from '../../shared/types'
import type { CountScene } from '../../video/count-layout'
import type { PageScene } from '../../video/page-layout'
import { keyWord, staged } from '../../video/stage'

const page = (file: string, title = 'Report 1963'): PageScene => ({
  file, width: 2400, height: 3100, tag: `${title} · p. 4`, marks: [{ x: 0.1, y: 0.4, width: 0.7, height: 0.013, ink: `${file}.ink.png` }],
})
const count: CountScene = { file: 'assets/count.png', pages: 120, tokens: 90_000, estimated: false, requests: 1, tag: 'Report · 1 PDF' }

function beat(id: string, extra: Partial<Beat['asset']> = {}, text = `${id} said something.`): Beat {
  return {
    id, kind: 'main', narration: text, caption: [{ text, color: 'white' }],
    asset: { query: id, source: 'page', status: 'ready', file: extra.page?.file ?? extra.count?.file ?? `assets/${id}.png`, mediaType: 'image', ...extra },
    durationSec: 4, transitionOut: { type: 'cut', frames: 0 },
  }
}

describe('two pages for the same finding', () => {
  const [p1, p2, p3] = [page('assets/a.jpg', 'Report 1963'), page('assets/b.jpg', 'Report 1971'), page('assets/c.jpg')]
  // The opening's question first, as a script opens; the pairs come after it.
  const after = (beats: Beat[], facts: string[][]) => staged([beat('q'), ...beats], [['f1'], ...facts]).slice(1)

  it('become one contrast across the two sentences, with the same pages and labels on both', () => {
    const out = after([beat('b1', { page: p1 }), beat('b2', { page: p2 }), beat('b3', { count })], [['f1'], ['f1'], []])
    const pair = { pages: [p1, p2], labels: ['1963', '1971'], beatIds: ['b1', 'b2'] }
    expect(out[0]!.asset.versus).toEqual({ side: 0, ...pair })
    expect(out[1]!.asset.versus).toEqual({ side: 1, ...pair })
    expect(out[2]!.asset).not.toHaveProperty('versus')
  })

  it('take their labels from the pages\' documents, not from what the sentences say', () => {
    const out = after([beat('b1', { page: p1 }, 'Back then, nobody knew.'), beat('b2', { page: p2 }, 'Eight years later, by 1999, they did.')], [['f1'], ['f1']])
    expect(out.map(b => b.asset.versus?.labels)).toEqual([['1963', '1971'], ['1963', '1971']])
  })

  it('pairs only next sentences that share their finding and show different pages, and each sentence once', () => {
    const unpaired = (beats: Beat[], facts: string[][]) => after(beats, facts).every(b => !b.asset.versus)
    expect(unpaired([beat('b1', { page: p1 }), beat('b2', { page: p2 })], [['f1'], ['f2']])).toBe(true)
    expect(unpaired([beat('b1', { page: p1 }), beat('b2', { page: p1 })], [['f1'], ['f1']])).toBe(true)
    expect(unpaired([beat('b1', { page: p1 }), beat('b2')], [['f1'], ['f1']])).toBe(true)
    expect(unpaired([beat('b1', { page: p1 }), beat('b2', { page: p2 })], [[], []])).toBe(true)
    expect(unpaired([beat('b1', { page: p1 }), beat('b2', { count }), beat('b3', { page: p2 })], [['f1'], ['f1'], ['f1']])).toBe(true)
    const three = after([beat('b1', { page: p1 }), beat('b2', { page: p2 }), beat('b3', { page: p3 })], [['f1'], ['f1'], ['f1']])
    expect(three.map(b => b.asset.versus?.side)).toEqual([0, 1, undefined])
  })

  it('leave the opening\'s scene out, even when it cites a page for the same finding', () => {
    const out = staged([beat('b1', { page: p1 }), beat('b2', { page: p2 }), beat('b3', { page: p3 })], [['f1'], ['f1'], ['f1']])
    expect(out.map(b => b.asset.versus?.side)).toEqual([undefined, 0, 1])
    expect(out[0]!.asset.hook).toBeDefined()
    // A first scene with no opening can start a pair.
    const bare = staged([{ ...beat('b1', { page: p1 }), kind: 'interstitial' }, beat('b2', { page: p2 })], [['f1'], ['f1']])
    expect(bare.map(b => b.asset.versus?.side)).toEqual([0, 1])
  })
})

describe('the opening', () => {
  const [p1, p2] = [page('assets/a.jpg'), page('assets/b.jpg')]

  it('goes on the first scene with each cited page once, first use first, and how much one request read', () => {
    const out = staged([beat('b1', { page: p2 }, 'Craters vanished.'), beat('b2', { page: p1 }), beat('b3', { page: p2 }), beat('b4', { count })], [[], [], [], []])
    expect(out[0]!.asset.hook).toEqual({ pages: [p2, p1], text: 'Craters vanished.', reach: { pages: 120, requests: 1 } })
    expect(out.slice(1).every(b => !b.asset.hook)).toBe(true)
  })

  it('leads with the pages its own finding cites, and marks the word the next sentences bear out', () => {
    const [early, late, other] = [page('assets/e.jpg', 'Report 1963'), page('assets/l.jpg', 'Report 1971'), page('assets/o.jpg', 'Report 1965')]
    const out = staged([
      beat('q', {}, 'Could the moon hold water?'),
      beat('a', { page: other }, 'The moon came up in another volume.'),
      beat('b', { page: early }, 'In 1963, water seemed possible.'),
      beat('c', { page: late }, 'Eight years later, detectors picked up water vapor.'),
      beat('n', { count }, 'We read all 120 pages in one request.'),
    ], [['f1'], ['f2'], ['f1'], ['f1'], []])
    expect(out[0]!.asset.hook).toEqual({ pages: [early, late, other], text: 'Could the moon hold water?', key: 'water', reach: { pages: 120, requests: 1 } })
    expect(out.map(b => b.asset.versus?.side)).toEqual([undefined, undefined, 0, 1, undefined])
  })

  it('works when its finding cites one page, or none', () => {
    expect(staged([beat('q', {}, 'Did it work?'), beat('b', { page: p1 }, 'It did work.')], [['f1'], ['f1']])[0]!.asset.hook)
      .toEqual({ pages: [p1], text: 'Did it work?', key: 'work' })
    expect(staged([beat('q', {}, 'Did it work?'), beat('b', { page: p1 })], [['f1'], ['f2']])[0]!.asset.hook)
      .toEqual({ pages: [p1], text: 'Did it work?' })
  })

  it('marks no word when none stands out', () => {
    expect(keyWord('\u6708\u306b\u6c34\u306f\u3042\u308b\u306e\u304b', ['1963\u5e74\u306e\u5dfb\u306f\u6c34\u306e\u53ef\u80fd\u6027\u3092\u8ff0\u3079\u308b'], [])).toBeUndefined()
    expect(keyWord('Could it be?', ['It could.'], ['It could be.'])).toBeUndefined()
  })

  it('works with one page and no count, whatever the first scene shows', () => {
    const out = staged([beat('b1'), beat('b2', { page: p1 })], [[], []])
    expect(out[0]!.asset.hook).toEqual({ pages: [p1], text: 'b1 said something.' })
  })

  it('says the caption as it is split into lines, else the narration', () => {
    const lead = { ...beat('b1', { page: p1 }), caption: [{ text: 'Two', color: 'white' as const }, { text: 'lines.', color: 'white' as const }] }
    expect(staged([lead], [[]])[0]!.asset.hook?.text).toBe('Two lines.')
    expect(staged([{ ...lead, caption: [] }], [[]])[0]!.asset.hook?.text).toBe('b1 said something.')
  })

  it('is left out of a video without cited pages, before the count, or with nothing to say', () => {
    const plain = [beat('b1'), beat('b2', { count })]
    expect(staged(plain, [[], []])).toEqual(plain)
    expect(staged([beat('b1', { count }), beat('b2', { page: p1 })], [[], []])[0]!.asset).not.toHaveProperty('hook')
    const silent = { ...beat('b1', { page: p1 }), narration: '', caption: [] }
    expect(staged([silent], [[]])[0]!.asset).not.toHaveProperty('hook')
    expect(staged([{ ...beat('b1', { page: p1 }), kind: 'interstitial' }], [[]])[0]!.asset).not.toHaveProperty('hook')
    expect(staged([], [])).toEqual([])
  })
})
