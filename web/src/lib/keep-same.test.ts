import { describe, expect, it } from 'vitest'
import type { Artifacts, StudioProject } from '../types'
import { keepSameArtifacts, keepSameVideo } from './keep-same'

const envelope = (kind: string, version: number, hash: string, body: unknown) => ({ kind, version, hash, inputs: {}, producedBy: { by: 'user' }, body })
const set = (o: Record<string, unknown>) => o as unknown as Artifacts

describe("artifact reuse", () => {
  it("reuses identical envelopes", () => {
    const prev = set({ assets: envelope('assets', 3, 'sha256:a', { tracks: [] }), beats: envelope('beats', 2, 'sha256:b', { beats: [] }) })
    const got = set({ assets: envelope('assets', 3, 'sha256:a', { tracks: [] }) })
    const out = keepSameArtifacts(prev, got)
    expect(out).toBe(prev)
    expect(out.assets).toBe(prev.assets)
  })

  it("updates version independently", () => {
    const prev = set({ assets: envelope('assets', 3, 'sha256:a', { tracks: [] }) })
    const got = set({ assets: envelope('assets', 4, 'sha256:a', { tracks: [] }) })
    const out = keepSameArtifacts(prev, got)
    expect(out.assets?.version).toBe(4)
    expect(out.assets?.body).toBe(prev.assets?.body)
  })

  it("keeps local edits", () => {
    const local = set({ assets: envelope('assets', 3, 'sha256:a', { tracks: [{ id: 'b' }, { id: 'a' }] }) })
    const canonical = set({ assets: envelope('assets', 3, 'sha256:a', { tracks: [{ id: 'a' }, { id: 'b' }] }) })
    expect(keepSameArtifacts(local, canonical).assets).toBe(canonical.assets)
  })

  it("replaces changed kinds", () => {
    const prev = set({ assets: envelope('assets', 3, 'sha256:a', { tracks: [] }), beats: envelope('beats', 2, 'sha256:b', { beats: [] }) })
    const got = set({ assets: envelope('assets', 4, 'sha256:c', { tracks: [1] }), beats: envelope('beats', 2, 'sha256:b', { beats: [] }) })
    const out = keepSameArtifacts(prev, got)
    expect(out).not.toBe(prev)
    expect(out.assets).toBe(got.assets)
    expect(out.beats).toBe(prev.beats)
  })

  it("adds and removes kinds", () => {
    const prev = set({ beats: envelope('beats', 2, 'sha256:b', { beats: [] }) })
    const added = keepSameArtifacts(prev, set({ audio: envelope('audio', 1, 'sha256:d', {}) }))
    expect(added.audio).toBeDefined()
    expect(added.beats).toBe(prev.beats)
    const gone = keepSameArtifacts(prev, set({ beats: undefined }))
    expect('beats' in gone && gone.beats === undefined).toBe(true)
  })

  it("reuses equivalent formats", () => {
    const prev: StudioProject['video'] = { beats: [], durationSec: 12 }
    expect(keepSameVideo(prev, { beats: [], durationSec: 12 })).toBe(prev)
    const next: StudioProject['video'] = { beats: [], durationSec: 13 }
    expect(keepSameVideo(prev, next)).toBe(next)
    expect(keepSameVideo(undefined, next)).toBe(next)
  })
})
