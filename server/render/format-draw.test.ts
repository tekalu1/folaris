import { describe, expect, it } from 'vitest'
import { resolveFrame } from 'xinema'
import type { DrawNode } from 'xinema'
import { createMainComposition } from '../../video/Main'
import { FORMATS, FPS, canvasOf } from '../../shared/style'
import { videoFrames } from '../../shared/backgrounds'
import { newClip } from '../../shared/clips'
import { objectOf } from '../../shared/objects'
import { defaultTracks } from '../../shared/tracks'
import type { Beat, Format, Track, VideoProps } from '../../shared/types'
import { videoPropsFor } from './props'

// The export's size follows the work's shape: the composition is built
// for a format, and everything it draws (the picture, the captions, the added
// tracks) is placed against that format's width and height. A work with no format
// stays 9:16 and draws what it drew before shapes existed.

const SIZES: Record<Format, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
}

function beat(id: string, seconds: number, extra: Partial<Beat> = {}): Beat {
  return {
    id,
    kind: 'main',
    narration: `${id}  voice`,
    caption: [{ text: `${id}  captions`, color: 'white' }],
    asset: { query: id, source: 'generated', status: 'ready', file: `assets/${id}.png`, mediaType: 'image' },
    audio: { file: `audio/${id}.wav`, durationSec: seconds - 0.5, provider: 'mock', hash: id },
    durationSec: seconds,
    transitionOut: { type: 'cut', frames: 0 },
    ...extra,
  }
}

const beats = [beat('b1', 2), beat('b2', 2)]
const base: VideoProps = { beats, fileBase: 'http://files/p1', fontUrl: '' }

/** A frame's drawn tree, flattened bottom first. */
function drawn(format: Format | undefined, props: VideoProps, frame: number): DrawNode[] {
  const flat: DrawNode[] = []
  const walk = (node: DrawNode) => {
    if (node.type === 'group') (node.children as readonly DrawNode[]).forEach(walk)
    else flat.push(node)
  }
  resolveFrame(createMainComposition('', format), props, frame).forEach(walk)
  return JSON.parse(JSON.stringify(flat)) as DrawNode[]
}

describe('the size of a work follows its shape', () => {
  it('gives each shape its own size, and the same frame rate', () => {
    for (const format of FORMATS) {
      const comp = createMainComposition('', format)
      expect(comp).toMatchObject({ ...SIZES[format], fps: FPS })
      expect(canvasOf(format)).toMatchObject(SIZES[format])
    }
  })

  it('keeps a work with no shape at 9:16, the size it always had', () => {
    expect(createMainComposition('')).toMatchObject({ width: 1080, height: 1920, fps: 30 })
    expect(createMainComposition('', null)).toMatchObject({ width: 1080, height: 1920 })
  })

  it('draws a work with no shape exactly as one that says 9:16 (same frames, same length)', () => {
    const tracks: Track[] = [{ id: 't1', kind: 'text', clips: [{ ...newClip('text', 'c1'), text: 'Title', fromSec: 0, toSec: 1 }] }, ...defaultTracks()]
    const props = { ...base, tracks }
    for (const frame of [0, 5, FPS, FPS * 2 + 3, FPS * 3]) expect(drawn(undefined, props, frame)).toEqual(drawn('9:16', props, frame))
    const none = createMainComposition('')
    const nine = createMainComposition('', '9:16')
    const length = (c: typeof none) => (typeof c.duration === 'function' ? c.duration(props) : c.duration)
    expect(length(none)).toBe(length(nine))
    expect(length(none)).toBe(videoFrames(beats, undefined, FPS))
  })

  it('does not change how long a work is when its shape changes', () => {
    const length = (format: Format) => {
      const c = createMainComposition('', format)
      return typeof c.duration === 'function' ? c.duration(base) : c.duration
    }
    for (const format of FORMATS) expect(length(format)).toBe(length('9:16'))
  })
})

describe('what is drawn is placed against the shape', () => {
  it('puts the caption at the middle of each shape, the same size, inside the width', () => {
    for (const format of FORMATS) {
      const { width, height } = SIZES[format]
      const text = drawn(format, base, 20).find((n) => n.type === 'text')
      expect(text, format).toMatchObject({ x: width / 2, y: height / 2 })
    }
    // 9:16 is what it was: the middle of 1080 x 1920.
    expect(drawn('9:16', base, 20).find((n) => n.type === 'text')).toMatchObject({ x: 540, y: 960 })
  })

  it('does not push a wide caption low: it stays at half the height', () => {
    const text = drawn('16:9', base, 20).find((n) => n.type === 'text')
    expect(text).toMatchObject({ x: 960, y: 540 })
  })

  it('keeps the caption size relative to the short side (72 px) in every shape', () => {
    const size = (format: Format) => (drawn(format, base, 20).find((n) => n.type === 'text') as unknown as { size: number }).size
    for (const format of FORMATS) expect(size(format)).toBe(size('9:16'))
  })

  it('fills an added image over the whole shape, and places an added text by the shape', () => {
    const image: Track = { id: 't1', kind: 'image', clips: [{ ...newClip('image', 'c1'), file: 'assets/t1.png', fromSec: 0, toSec: 4 }] }
    const text: Track = { id: 't2', kind: 'text', clips: [{ ...newClip('text', 'c1'), text: 'Title', fromSec: 0, toSec: 4, x: 0.25, y: 0.1 }] }
    const props = { ...base, tracks: [text, image, ...defaultTracks()] }
    for (const format of FORMATS) {
      const { width, height } = SIZES[format]
      const nodes = drawn(format, props, FPS)
      const added = nodes.find((n) => n.type === 'image' && n.src.endsWith('t1.png'))
      expect(added, format).toMatchObject({ x: 0, y: 0, width, height })
      expect(nodes.find((n) => n.type === 'text' && JSON.stringify(n.lines).includes('Title')), format).toMatchObject({ x: width * 0.25, y: height * 0.1 })
    }
  })

  it('places an added 2D object by the shape: its width is the share of the shape\'s width', () => {
    const star: Track = {
      id: 't1',
      kind: 'object2d',
      clips: [{ ...newClip('object2d', 'c1'), object: objectOf('object2d', { shape: 'star', color: 'cream' }), x: 0.5, y: 0.5, w: 0.2, fromSec: 0, toSec: 4 }],
    }
    const props = { ...base, tracks: [star, ...defaultTracks()] }
    for (const format of FORMATS) {
      const { width, height } = SIZES[format]
      const shape = drawn(format, props, FPS).find((n) => n.type === 'path')
      expect(shape, format).toMatchObject({ x: width * 0.5 - (width * 0.2) / 2, y: height * 0.5 - (width * 0.2) / 2, width: width * 0.2, height: width * 0.2 })
    }
  })
})

describe('the preview and the export are the same size and crop', () => {
  it('hands the shape to the renderer with the rest of the props', () => {
    const input = { id: 'p1', beats }
    expect(videoPropsFor(input, 'tok').format).toBeUndefined()
    for (const format of FORMATS) expect(videoPropsFor({ ...input, format }, 'tok').format).toBe(format)
  })

  it('hands the work voice volume to the renderer only when it is set', () => {
    const input = { id: 'p1', beats }
    expect(videoPropsFor(input, 'tok').voiceGainDb).toBeUndefined()
    expect(videoPropsFor({ ...input, voiceGainDb: 0 }, 'tok').voiceGainDb).toBeUndefined()
    expect(videoPropsFor({ ...input, voiceGainDb: -4 }, 'tok').voiceGainDb).toBe(-4)
  })

  it('draws the same tree from the props the export gets as from the props the preview builds', () => {
    for (const format of FORMATS) {
      const exported = videoPropsFor({ id: 'p1', beats, format }, 'tok', 'http://files')
      // The preview builds the same composition for the same shape (xinema-preview.tsx) and hands it the same beats and tracks.
      const preview: VideoProps = { beats, fileBase: exported.fileBase, fontUrl: exported.fontUrl, format }
      for (const frame of [0, FPS, FPS * 3]) expect(drawn(format, preview, frame)).toEqual(drawn(exported.format, { ...exported, bgm: undefined }, frame))
      const comp = createMainComposition(exported.fontUrl, exported.format)
      expect(comp).toMatchObject(SIZES[format])
    }
  })

  it('covers the picture to the shape, so the preview and the export crop the same', () => {
    for (const format of FORMATS) {
      const { width, height } = SIZES[format]
      const picture = drawn(format, base, 5).find((n) => n.type === 'image')
      // The scene picture is drawn "cover" over the whole shape (no explicit box): both draw the same node.
      expect(picture, format).toMatchObject({ type: 'image', fit: 'cover' })
      expect(canvasOf(format).width / canvasOf(format).height).toBeCloseTo(width / height, 6)
    }
  })
})
