import { describe, expect, it } from 'vitest'
import type { BeatSpec, ProjectStatus, SceneRemake } from '@shared/types'
import { changedRows, remakeOf, remakePlan, voiceRemakeIds } from './remake'

const beat = (id: string, narration: string, caption = narration) =>
  ({ id, kind: 'main', narration, caption: caption ? [{ text: caption, color: 'white' }] : [], asset: { query: id } }) as unknown as BeatSpec

const beats = [beat('b1', 'First.'), beat('b2', 'Second.'), beat('b3', '', 'Captions only')]

describe('voiceRemakeIds', () => {
  const scenes = [...beats, { ...beat('b4', 'Custom voice.'), voiceId: 'own' }]
  it("changes project voice", () => {
    expect(voiceRemakeIds(scenes, false)).toEqual(['b1', 'b2'])
    expect(voiceRemakeIds(scenes, true)).toEqual(['b1', 'b2', 'b4'])
  })
  it("handles unmade scenes", () => {
    const made = { b1: {}, b4: {} }
    expect(voiceRemakeIds(scenes, false, made)).toEqual(['b1'])
    expect(voiceRemakeIds(scenes, true, made)).toEqual(['b1', 'b4'])
    expect(voiceRemakeIds(scenes, true, {})).toEqual([])
  })
})

const remake = (beatId: string, why: SceneRemake['why'], picture = true, voice = false): SceneRemake => ({ beatId, picture, voice, why })

describe('remakeOf', () => {
  it("loads generation state", () => {
    const list = [remake('b2', ['words'], false, true)]
    const status = { stages: [{ kind: 'script', state: 'done' }, { kind: 'beats', state: 'stale', remake: list }] } as unknown as ProjectStatus
    expect(remakeOf(status)).toBe(list)
    expect(remakeOf(null)).toEqual([])
  })
})

describe('changedRows', () => {
  it("targets edited and new scenes", () => {
    const rows = changedRows([remake('b1', ['look']), remake('b2', ['words'], false, true), remake('b3', ['missing']), remake('b4', ['voice'], false, true)])
    expect([...rows]).toEqual(['b2', 'b3'])
  })
})

describe('remakePlan', () => {
  it("remakes a single changed line", () => {
    const plan = remakePlan([remake('b2', ['words'], false, true)], beats)
    expect(plan.rows).toEqual([{ beatId: 'b2', n: 2, text: 'Second.', picture: false, voice: true }])
    expect(plan).toMatchObject({ all: false, look: false, voice: false })
  })

  it("applies style changes globally", () => {
    const plan = remakePlan([remake('b3', ['look']), remake('b1', ['look']), remake('b2', ['look'])], beats)
    expect(plan.rows.map((r) => r.n)).toEqual([1, 2, 3])
    expect(plan.rows[2].text).toBe('Captions only')
    expect(plan).toMatchObject({ all: true, look: true, voice: false })
  })
})
