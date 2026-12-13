import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { resolveFrame } from 'xinema'
import { createMainComposition } from '../../video/Main'
import { FPS } from '../../shared/style'

const dir = await mkdtemp(join(tmpdir(), 'photo-focus-'))
process.env.FOLARIS_DATA_DIR = dir
afterAll(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))

it("preserves image focus and zoom", async () => {
  const { createProjectDir, saveArtifact } = await import('../artifacts/index')
  const { composeBeats, composeTimeline, normalizeBeatSpec } = await import('../artifacts/compose')
  const { readArtifacts } = await import('../artifacts/store')
  const { trackOps } = await import('../ops/tracks')
  const { parseArgs } = await import('../ops/registry')
  const { renderContent, videoPropsFor } = await import('./props')
  const id = 'p-photo-focus'
  const userId = 'u-focus'
  await createProjectDir(id, userId)
  const producedBy = { tool: 'test' }
  await saveArtifact(id, { kind: 'brief', producedBy, body: { theme: 'Harbor', title: 'Harbor', targetSec: 10, voice: { provider: 'mock' } } })
  await saveArtifact(id, { kind: 'assets', producedBy, body: { items: { b: { file: 'assets/b.png', source: 'generated', status: 'ready', queryUsed: 'Harbor' } } } })
  await saveArtifact(id, { kind: 'beats', producedBy, body: { beats: [
    normalizeBeatSpec({ id: 'a', narration: 'Morning', holdSec: 4 }),
    normalizeBeatSpec({ id: 'b', narration: 'Harbor', holdSec: 6 }),
  ] } })
  const op = trackOps.find(o => o.id === 'clips.set')!
  const pair = (a: number, b: number) => [{ t: 0, v: a, ease: 'linear' }, { t: 3.5, v: b, ease: 'linear' }]
  const keys = { x: pair(0, 1), y: pair(0.25, 0.75), w: pair(1, 2) }
  await op.run({ projectId: id, userId, tool: op.tool }, parseArgs(op, { trackId: 'scenes', clipId: 'visual:b', scene: 'b', keys }))
  const saved = await readArtifacts(id)
  const beats = composeBeats(saved)
  const { timeline, music } = composeTimeline(saved)
  expect(timeline.tracks.find(t => t.id === 'scenes')!.clips[1]!.keys).toEqual(keys)
  const content = renderContent(beats, timeline, music, { captions: true, voice: true, bgm: true })
  const props = videoPropsFor({ id, ...content }, 'token')
  const exported = JSON.parse(JSON.stringify(props))
  const preview = createMainComposition('')
  const output = createMainComposition(props.fontUrl, props.format)
  for (const sec of [4, 5.5, 7.5]) {
    const frame = sec * FPS
    const q = (sec - 4) / 3.5
    const nodes = resolveFrame(preview, { ...props, beats, timeline }, frame)
    expect(nodes).toEqual(resolveFrame(output, exported, frame))
    expect(nodes).toContainEqual(expect.objectContaining({ type: 'image', focus: [q, 0.25 + q / 2], scale: 1 + q }))
  }
})
