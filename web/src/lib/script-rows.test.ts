import { describe, expect, it } from 'vitest'
import { referenceRows } from './script-rows'
import type { AssetsBody, BeatSpec, ScriptSentence } from '@shared/types'
import { newClip } from '@shared/clips'
import { shortRows, applySceneChange, directionChange, lengthChange, musicLine, readSec, sceneChange, scriptRows, toggleWord, voiceChange } from './script-rows'

const sentences: ScriptSentence[] = [
  { id: 's1', text: 'First line.', factIds: [] },
  { id: 's2', text: 'Second line.', factIds: [] },
]

const beat = (id: string, sentenceId: string, narration: string, extra: Partial<BeatSpec> = {}) =>
  ({ id, sentenceId, narration, caption: [{ text: narration, color: 'white' }], asset: { query: id }, ...extra }) as BeatSpec

const beats = [beat('b1', 's1', 'First line.'), beat('b2', 's2', ''), beat('b3', 's2', 'Second line.')]

const assets = {
  items: {
    b1: { status: 'ready', file: 'assets/b1.png' },
    b2: { status: 'ready', file: 'assets/b2.mp4', mediaType: 'video' },
    b3: { status: 'failed', file: 'assets/b3.png' },
  },
} as unknown as AssetsBody

it("reorders split rows", () => {
  const policy = { id: 'p', target: '1', instruction: 'Pause', sourceSceneIds: ['a'] }
  const refs = [{ id: 'r', kind: 'video' as const, title: 'Trip', by: 'user' as const, at: '', policies: [policy] }]
  const uses = [{ ...policy, refId: 'r', policyId: 'p', outcome: { sentenceIds: ['s2'] } }]
  expect(referenceRows(refs, uses, sentences, [])[0]?.targets).toEqual([{ id: 's2', n: 2 }])
  expect(referenceRows(refs, uses, sentences, [...beats].reverse())[0]?.targets).toEqual([{ id: 'b3', n: 1 }, { id: 'b2', n: 2 }])
  expect(referenceRows(refs, uses, sentences, beats.slice(0, 1))[0]?.outcome).toEqual({ removed: true })
  const rewritten = sentences.map(s => ({ ...s, rewritten: true as const }))
  const hit = { ref: 1, scene: 1, ours: [], source: [], size: 14 }
  expect(referenceRows(refs, uses, rewritten, [], new Map([['s2', hit]]))[0]).toMatchObject({ similar: true, rewritten: false })
  expect(referenceRows(refs, uses, rewritten, [], new Map([['s1', hit]]))[0]).toMatchObject({ similar: false, rewritten: true })
  policy.instruction = 'Reorder'
  expect(referenceRows(refs, uses, sentences, beats)).toEqual([])
})

describe('scriptRows', () => {
  it("uses rows after splitting", () => {
    const { rows, total } = scriptRows(sentences, beats, true, assets)
    expect(rows.map((r) => r.id)).toEqual(['b1', 'b2', 'b3'])
    expect(rows.every((r) => r.scene)).toBe(true)
    expect(rows[0].start).toBe(0)
    expect(rows[1].start).toBeGreaterThan(0)
    expect(rows[2].start).toBeGreaterThan(rows[1].start - 1e-9)
    expect(total).toBeGreaterThan(rows[2].start)
    expect(rows.map((r) => r.art)).toEqual(['assets/b1.png', 'assets/b2.mp4', undefined])
    expect(rows.map((r) => r.video)).toEqual([false, true, false])
  })

  it("uses sentences before splitting", () => {
    const { rows } = scriptRows(sentences, [], false, assets)
    expect(rows.map((r) => [r.id, r.scene, r.text])).toEqual([
      ['s1', false, 'First line.'],
      ['s2', false, 'Second line.'],
    ])
    expect(rows.every((r) => r.art === undefined)).toBe(true)
  })

  it("handles silent interludes", () => {
    const { rows } = scriptRows(sentences, [beat('b9', 's1', '', { kind: 'interstitial' } as Partial<BeatSpec>)], true)
    expect(rows[0].silent).toBe(true)
  })
})

describe('sceneChange', () => {
  const row = { text: 'Original sentence.', caption: [{ text: 'Original', color: 'yellow' as const }, { text: 'Line.', color: 'white' as const }], silent: false }

  it("skips unchanged rows", () => {
    expect(sceneChange(row, { text: ' Original sentence. ', caption: 'Original\nLine.\n' })).toEqual({})
  })

  it("edits narration independently", () => {
    expect(sceneChange(row, { text: 'New line.', caption: 'Original\nLine.' })).toEqual({ narration: 'New line.' })
  })

  it("splits caption lines", () => {
    expect(sceneChange(row, { text: 'Original sentence.', caption: 'Fixed\n\nLine.\nAdded line' })).toEqual({
      caption: [
        { text: 'Fixed', color: 'yellow' },
        { text: 'Line.', color: 'white' },
        { text: 'Added line', color: 'white' },
      ],
    })
  })

  it("preserves text on color changes", () => {
    expect(sceneChange(row, { text: 'Original sentence.', caption: 'Original\nLine.', colors: ['yellow', 'red'] })).toEqual({
      caption: [
        { text: 'Original', color: 'yellow' },
        { text: 'Line.', color: 'red' },
      ],
    })
    expect(sceneChange(row, { text: 'Original sentence.', caption: 'Original\nLine.', colors: ['yellow', 'white'] })).toEqual({})
  })

  it("handles empty narration", () => {
    expect(sceneChange(row, { text: '  ', caption: 'Original\nLine.' })).toEqual({})
    expect(sceneChange({ ...row, silent: true }, { text: 'Write even if', caption: 'Original\nLine.' })).toEqual({})
  })
})

describe('voiceChange', () => {
  it("returns modified fields", () => {
    expect(voiceChange({}, { voiceId: '', gainDb: 0 })).toEqual({})
    expect(voiceChange({}, { voiceId: 'hikari', gainDb: 0 })).toEqual({ voiceId: 'hikari' })
    expect(voiceChange({ voiceId: 'hikari', voiceGainDb: 2 }, { voiceId: 'hikari', gainDb: 2 })).toEqual({})
    expect(voiceChange({ voiceId: 'hikari', voiceGainDb: 2 }, { voiceId: '', gainDb: 2 })).toEqual({ voiceId: '' })
    expect(voiceChange({ voiceGainDb: 2 }, { voiceId: '', gainDb: 0 })).toEqual({ voiceGainDb: 0 })
  })
})

describe("direction and duration", () => {
  it("includes voice, duration and notes", () => {
    const list = [beat('b1', 's1', 'a', { voiceId: 'hikari', holdSec: 4, direction: 'Close up' }), beat('b2', 's2', '')]
    const { rows } = scriptRows(sentences, list, true)
    expect(rows[0]).toMatchObject({ voiceId: 'hikari', holdSec: 4, direction: 'Close up' })
    expect(rows[1].holdSec).toBeUndefined()
    expect(rows[0].seconds).toBeGreaterThan(0)
  })

  it("directionChange", () => {
    expect(directionChange({}, '  ')).toEqual({})
    expect(directionChange({ direction: 'a' }, 'a')).toEqual({})
    expect(directionChange({ direction: 'a' }, '')).toEqual({ direction: '' })
    expect(directionChange({}, 'x'.repeat(300)).direction).toHaveLength(200)
  })

  it("lengthChange", () => {
    expect(lengthChange({}, { fixed: false, sec: 3 })).toEqual({})
    expect(lengthChange({ holdSec: 3 }, { fixed: false, sec: 3 })).toEqual({ holdSec: null })
    expect(lengthChange({}, { fixed: true, sec: 2.5 })).toEqual({ holdSec: 2.5 })
    expect(lengthChange({ holdSec: 2.5 }, { fixed: true, sec: 2.5 })).toEqual({})
  })

  it("validates duration input", () => {
    expect(readSec('3')).toBe(3)
    expect(readSec(' 0.5 ')).toBe(0.5)
    expect(readSec('0.1')).toBeNull()
    expect(readSec('601')).toBeNull()
    expect(readSec('')).toBeNull()
    expect(readSec('abc')).toBeNull()
  })

  it("applies scene changes", () => {
    const b = { voiceId: 'hikari', holdSec: 3, direction: 'a' }
    expect(applySceneChange(b, { holdSec: null, direction: '' })).toEqual({ voiceId: 'hikari' })
    expect(applySceneChange(b, { holdSec: 5, direction: 'b' })).toEqual({ voiceId: 'hikari', holdSec: 5, direction: 'b' })
    expect(applySceneChange(b, { voiceId: '' })).toEqual({ voiceId: '', holdSec: 3, direction: 'a' })
  })

  it('toggleWord / musicLine', () => {
    expect(toggleWord('', 'Quiet', ', ')).toBe('Quiet')
    expect(toggleWord('Quiet, Bright', 'Quiet', ', ')).toBe('Bright')
    expect(toggleWord('Quiet', 'Bright', ', ')).toBe('Quiet, Bright')
    expect(musicLine({ mood: 'Calm', words: 'Piano' })).toBe('Calm・Piano')
    expect(musicLine({ mood: ' ' })).toBe('')
    expect(musicLine()).toBe('')
  })
})

it("sorts extra clips by start", () => {
  const clip = (id: string, fromSec: number) => ({ ...newClip('text', id), origin: 0, fromSec })
  const tracks = [
    { id: 'caption', main: true as const, kind: 'text' as const, clips: [
      { ...clip('main', 0), role: 'caption' as const, scene: 'a', beatId: 'a' },
      { ...clip('copy', 2), scene: 'a' }, clip('outside', 1),
    ] },
    { id: 'bgm', kind: 'sound' as const, soundKind: 'bgm', clips: [
      { ...clip('second', 5), musicId: 'm' }, { ...clip('first', 0), musicId: 'm' },
    ] },
  ]
  const before = structuredClone(tracks)
  const rows = shortRows(tracks, [{ from: 0, to: 60 }, { from: 60, to: 120 }], 30)
  expect(rows.map(row => row.map(x => x.clip.id))).toEqual([['outside'], ['copy', 'second']])
  expect(tracks).toEqual(before)
})
