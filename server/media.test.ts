import { describe, expect, it } from 'vitest'
import { musicSegments } from '../shared/music'
import { estimateDurationSec, estimateSpeechSec } from '../shared/style'
import type { Beat, MusicTrack } from '../shared/types'
import { normalizeBeat } from './lib/beats'
import { bingCandidates, candidateFor, publicUrl, rememberCandidate } from './providers/media'

const track: MusicTrack = { id: 'song', file: 'music/a.mp3', title: 'A', source: 'generated', credit: 'AI' }
const beat = (durationSec: number, bgm?: Beat['bgm']): Beat => ({ ...normalizeBeat({ narration: 'Short line.' }, { provider: 'mock' }), durationSec, bgm })
describe('continuous scene music', () => {
  it('keeps one playback across inherited scenes and ends it at a stop cue', () => {
    const segments = musicSegments([beat(2), beat(2, { track }), beat(3), beat(2, null), beat(1)])
    expect(segments).toMatchObject([{ from: 60, frames: 150, track, gainDb: -18, fadeIn: false, fadeOut: false, duck: true, voices: [] }])
  })
  it('starts a selected song at the exact boundary and follows scene reordering', () => {
    const a = beat(1, { track }), b = beat(2), c = beat(3, { track, gainDb: -25 })
    expect(musicSegments([a, b, c]).map(s => [s.from, s.frames, s.gainDb])).toEqual([[0, 90, -18], [90, 90, -25]])
    expect(musicSegments([b, a, c]).map(s => [s.from, s.frames])).toEqual([[60, 30], [90, 90]])
  })
})
describe('media inputs', () => {
  it('decodes search metadata and deduplicates the actual image URL', () => {
    const html = '<a m="{&quot;murl&quot;:&quot;https://example.com/a.jpg&quot;,&quot;purl&quot;:&quot;https://example.com/page&quot;,&quot;t&quot;:&quot;Ad&quot;}"></a>'
    expect(bingCandidates(html + html)).toHaveLength(1)
    expect(bingCandidates(html)[0]).toMatchObject({ title: 'Ad', sourceUrl: 'https://example.com/page', unrestricted: true })
  })
  it('binds a candidate to the project which searched for it', () => {
    const item = rememberCandidate('p1', { kind: 'image', url: 'https://example.com/a.jpg', sourceUrl: 'https://example.com', title: 'A', license: 'Unverified', unrestricted: true })
    expect(candidateFor('p1', item.id)).toEqual(item)
    expect(() => candidateFor('p2', item.id)).toThrow()
  })
  it('rejects local URLs, credentials and non-HTTP protocols', async () => {
    for (const url of ['http://127.0.0.1/a', 'http://192.168.1.1', 'http://[::1]/', 'file:///a', 'https://user:pw@example.com']) await expect(publicUrl(url)).rejects.toThrow()
  })
})
describe('pacing', () => {
  it('estimates shorter speech at faster speeds', () => {
    expect(estimateSpeechSec(['Today we discuss phones.'], 1.3)).toBeLessThan(estimateSpeechSec(['Today we discuss phones.'], 1))
    expect(estimateDurationSec('Today we discuss phones.', 1.3)).toBeLessThan(estimateDurationSec('Today we discuss phones.', 1))
  })
})
