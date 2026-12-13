import type { EditorTrack } from '../../lib/tracks'
import { adjustRange } from './timeline/ClipCell'
import { newClip } from '@shared/clips'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../i18n'
import { Playhead } from '../../lib/playhead'
import i18next from 'i18next'
import { sceneItems, StudioTimeline, type TimelineScene } from './StudioTimeline'

vi.mock('../../lib/playhead', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../lib/playhead')>()
  return { ...mod, usePlayhead: <T,>(playhead: Playhead, select: (p: Playhead) => T) => select(playhead) }
})

beforeEach(() => {
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn(), location: { origin: 'https://studio.test' } })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const pen = { scene: null, voice: null, caption: null, bgm: false, band: null, vo: false, track: null, clip: null }

function scene(id: string, from: number, to: number, file: string, video: boolean): TimelineScene {
  return { id, from, to, file, video, busy: false, voiceBusy: false, caption: '', narration: '', unverified: false }
}

function draw(scenes: readonly TimelineScene[], track?: EditorTrack, compact = false): string {
  const total = scenes.at(-1)?.to ?? 0
  return renderToStaticMarkup(
    createElement(StudioTimeline, {
      projectId: 'p1',
      scenes,
      tracks: track ? [track] : [{ id: 'tr-scenes', kind: 'video', clips: scenes.map(s => ({ ...newClip('video', s.id), origin: s.from / 30, beatId: s.id, scene: s.id, fromSec: s.from / 30, toSec: s.to / 30 })) }],
      total,
      fps: 30,
      playhead: new Playhead(),
      marks: [],
      compact,
      onSeek: () => undefined,
      onGrab: () => undefined,
      onLetGo: () => undefined,
      pen: track ? { ...pen, track: track.id, clip: track.clips[0]!.id } : pen,
      onPencil: () => undefined,
      onAddTrack: async () => null,
      onMoveTrack: () => undefined,
      onRemoveTrack: () => undefined,
      onAddClip: () => undefined,
      onClipKeys: () => undefined,
      onMoveScene: () => undefined,
      onAddScene: () => undefined,
      onRemoveScene: () => undefined,
    }),
  )
}

describe("scene menu", () => {
  it.each([true, false])('allows insertion before the first scene (vertical %s)', (vertical) => {
    const onAddScene = vi.fn()
    const ops = { onAddScene, onMoveScene: vi.fn(), onRemoveScene: vi.fn() }
    const items = (index: number, count: number) => sceneItems(i18next.t, index, count, ops, vi.fn(), vertical)
    const first = items(0, 1)
    first.find((item) => item.label === 'Add a scene at the start')!.onSelect()
    expect(onAddScene).toHaveBeenCalledWith(0, 'before')
    expect(items(1, 2).some((item) => item.key === 'prepend')).toBe(false)
    first.find((item) => item.label === 'Add a scene after')!.onSelect()
    expect(onAddScene).toHaveBeenCalledWith(0, 'after')
  })
})

describe("timeline thumbnails", () => {
  it("renders video clips", () => {
    const html = draw([
      scene('b1', 0, 30, 'assets/b1.mp4', true),
      scene('b2', 30, 60, 'assets/b2.jpg', false),
      scene('b3', 60, 90, '', false),
    ])

    expect(html).toContain('<video')
    expect(html).toContain('https://studio.test/files/p1/assets/b1.mp4')
    expect(html).not.toContain('assets/b1.mp4?w=')
    expect(html).toContain('<img')
    expect(html).toContain('assets/b2.jpg?w=')
    expect(html.match(/<video/g)).toHaveLength(1)
    expect(html.match(/<img/g)).toHaveLength(1)
    expect(html).toContain('bg-raised-2')
  })
})

describe("clip movement and trimming", () => {
  const range = { from: 5, to: 7, min: 4, max: 8 }
  it("bounds scene clips", () => {
    expect(adjustRange(range, 'move', 3)).toEqual({ from: 6, to: 8 })
    expect(adjustRange({ ...range, min: 0, max: 20 }, 'move', 3)).toEqual({ from: 8, to: 10 })
  })
  it("fixes the opposite edge", () => {
    expect(adjustRange(range, 'left', -3)).toEqual({ from: 4, to: 7 })
    expect(adjustRange(range, 'right', -3)).toEqual({ from: 5, to: 5.5 })
  })
})

it.each([true, false])('shows both image and audio points (compact %s)', compact => {
  for (const kind of ['video', 'sound'] as const) {
    const name = kind === 'video' ? 'x' : 'pan'
    const keys = { [name]: [0, 3.5].map(t => ({ t, v: t ? 1 : 0, ease: 'linear' as const })) }
    const html = draw([scene('b', 0, 240, 'a.png', false)], { id: 't', kind, main: true,
      clips: [{ ...newClip(kind, 'c'), origin: 0, fromSec: 4, toSec: 8, keys }] }, compact)
    expect(html).toContain('data-line-clip')
    expect(html).toContain('key at 0.0 s')
    expect(html).toContain('key at 3.5 s')
  }
})
