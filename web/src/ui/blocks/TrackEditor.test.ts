import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { newClip } from '@shared/clips'
import { START_LOOK } from '@shared/text-look'
import type { Track } from '@shared/types'
import '../../i18n'
import { Playhead } from '../../lib/playhead'
import { TrackEditor } from './TrackEditor'
import { choices } from './track-editor/Effects'
import { favorites, usedColors } from './track-editor/ColorMenu'

vi.mock('../../lib/playhead', async importOriginal => ({
  ...await importOriginal<typeof import('../../lib/playhead')>(),
  usePlayhead: <T,>(p: Playhead, read: (p: Playhead) => T) => read(p),
}))
afterEach(() => { vi.unstubAllGlobals() })

it("offers compatible effects once", () => {
  const kinds = (kind: Track['kind']) => choices(kind).map(item => item.kind)
  expect(kinds('text')).toEqual(['glow', 'rise', 'zoom', 'fade'])
  for (const kind of ['video', 'image'] as const) expect(kinds(kind)).toEqual(['push', 'flow', 'fade'])
  for (const kind of ['voice', 'sound', 'object2d', 'object3d'] as const) expect(kinds(kind)).toEqual(['fade'])
})

it("loads project colors", () => {
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'folaris.colors.one' ? '["#abcdef","red"]' : null })
  expect(favorites('one')).toEqual(['#ABCDEF'])
  expect(favorites('two')).toEqual([])
})

it.each(['text', 'sound'] as const)('opens only the selected %s settings', kind => {
  vi.stubGlobal('window', { addEventListener: vi.fn(), location: { origin: 'https://studio.test' } })
  const first = { ...newClip(kind, 'first'), text: 'original', look: START_LOOK }
  const copy = { ...first, id: 'copy', text: 'selected', x: 0.7, look: { ...START_LOOK, color: '#112233' } }
  const tracks = [{ id: 'row', kind, clips: [first, copy] }]
  const noop = vi.fn()
  const html = renderToStaticMarkup(createElement(TrackEditor, {
    projectId: 'one', pencil: { type: 'track', id: 'row', clip: 'copy', tab: 'values' }, place: 'sheet',
    tracks, scenes: [], bands: [], music: {}, voice: { speed: 1, gainDb: 0 }, voices: [], voDirty: false,
    playhead: new Playhead(), onOpen: noop, onPicture: noop, onScene: noop, onSong: noop, onSongRemove: noop,
    onBands: noop, onTrack: noop, onAddClip: noop, onRemoveClip: noop, onVoice: noop, onVoiceUndo: noop,
    onSample: noop, onAsk: noop, onClose: noop,
  }))
  expect(html).toContain('bottom-0')
  if (kind === 'text') {
    expect(html).toContain('selected')
    expect(html).not.toContain('original')
    expect(html).toContain('#112233')
    expect(usedColors(tracks)).toEqual(['#FFFFFF', '#112233'])
    expect(first.look.color).toBe('#FFFFFF')
  } else {
    expect(html).toContain('Pan')
    expect(html).toContain('Volume')
    expect(html).not.toContain('Position X')
    expect(usedColors(tracks)).toEqual([])
  }
})
