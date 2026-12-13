import { createCanvas, Path2D } from '@napi-rs/canvas'
import { describe, expect, it } from 'vitest'
import { renderContent, videoPropsFor } from './props'
import { musicSegments, segmentGain } from '../../shared/music'
import { audioTracks, compositionMeta, drawFrame, resolveFrame } from 'xinema'
import type { DrawNode } from 'xinema'
import { createMainComposition } from '../../video/Main'
import { objectOf } from '../../shared/objects'
import type { ClipObject } from '../../shared/types'
import { fixed1, objectBox } from '../../video/objects'
import { canvasOf } from '../../shared/style'
import { newClip, valuesAt } from '../../shared/clips'
import { defaultTracks, timelineOf } from '../../shared/tracks'
import type { Beat, Clip, MusicTrack, Track, VideoProps } from '../../shared/types'

// What the export draws for a video's tracks: the 4 starting tracks
// draw exactly what a video from before tracks drew, and an added track's clips
// are drawn (or played) inside their spans, in front of the tracks below them,
// with the values (and keyframes) the preview draws.

const song: MusicTrack = { id: 'm1', file: 'music/m1.mp3', title: 'Morning', source: 'generated', credit: 'AI Generated' }

function beat(id: string, seconds: number, extra: Partial<Beat> = {}): Beat {
  return {
    id,
    kind: 'main',
    narration: `${id}  voice`,
    caption: [{ text: `${id}  captions`, color: 'white' }],
    asset: { query: id, source: 'generated', status: 'ready', file: `assets/${id}.png`, mediaType: 'image' },
    audio: { file: `audio/${id}.wav`, durationSec: seconds - 0.5, provider: 'mock', hash: id },
    durationSec: seconds,
    keys: { w: [{ t: 0, v: 1, ease: 'linear' }, { t: seconds, v: 1.1, ease: 'linear' }] },
    transitionOut: { type: 'cut', frames: 0 },
    ...extra,
  }
}

const beats = [beat('b1', 2, { bgm: { track: song } }), beat('b2', 2)]
const base: VideoProps = { beats, fileBase: 'http://files/p1', fontUrl: '' }
const comp = createMainComposition('')
const canvas = canvasOf()
const fps = canvas.fps

/** A track of one kind holding the clips given (each over the start of its kind). */
function track(id: string, kind: Track['kind'], ...clips: (Partial<Clip> & { id: string })[]): Track {
  return { id, kind, clips: clips.map((c) => ({ ...newClip(kind, c.id), ...c })) }
}

/** A frame's drawn tree, flattened bottom first, without the functions (volume) that cannot be compared. */
function drawn(props: VideoProps, frame: number): DrawNode[] {
  const flat: DrawNode[] = []
  const walk = (node: DrawNode) => {
    // A resolved group holds only drawn nodes (the spans are already resolved).
    if (node.type === 'group') (node.children as readonly DrawNode[]).forEach(walk)
    else flat.push(node)
  }
  resolveFrame(comp, props, frame).forEach(walk)
  return JSON.parse(JSON.stringify(flat)) as DrawNode[]
}

const heard = (props: VideoProps) => audioTracks(comp, props).map((a) => ({ src: a.src, start: a.start, duration: a.duration }))
const imagesOf = (nodes: DrawNode[], name: string) => nodes.filter((n) => n.type === 'image' && n.src.endsWith(name))

describe('the export draws the tracks', () => {
  it('draws a video with the 4 starting tracks exactly as a video from before tracks', () => {
    const withTracks = { ...base, tracks: defaultTracks() }
    for (const frame of [0, 10, fps * 2 - 1, fps * 2, fps * 3 + 5]) expect(drawn(withTracks, frame)).toEqual(drawn(base, frame))
    expect(heard(withTracks)).toEqual(heard(base))
  })

  it('draws an added image in front, only inside its span, filling the picture as it did', () => {
    const image = track('t1', 'image', { id: 'c1', file: 'assets/t1.png', title: 'Morning photo', fromSec: 1, toSec: 3 })
    const props = { ...base, tracks: [image, ...defaultTracks()] }
    const inside = drawn(props, fps * 2)
    expect(inside.at(-1)).toMatchObject({ type: 'image', src: 'http://files/p1/assets/t1.png', fit: 'cover', x: 0, y: 0, width: canvas.width, height: canvas.height })
    expect(imagesOf(drawn(props, fps / 2), 't1.png')).toHaveLength(0)
    expect(imagesOf(drawn(props, fps * 3 + 1), 't1.png')).toHaveLength(0)
  })

  it('puts an added track below the captions when it sits below them', () => {
    const image = track('t1', 'image', { id: 'c1', file: 'assets/t1.png' })
    const [scenes, caption, ...rest] = defaultTracks()
    const props = { ...base, tracks: [scenes!, caption!, image, ...rest] }
    const frame = drawn(props, fps)
    expect(frame.at(-1)?.type).toBe('text')
    expect(frame.at(-2)).toMatchObject({ type: 'image', src: 'http://files/p1/assets/t1.png' })
  })

  it('draws an added text, and plays an added voice and sound in their spans', () => {
    const tracks: Track[] = [
      track('t1', 'text', { id: 'c1', text: 'Title\nMorning walk', fromSec: 0, toSec: 1 }),
      track('t2', 'voice', { id: 'c1', file: 'audio/track-t2.wav', fromSec: 2, toSec: 3 }),
      track('t3', 'sound', { id: 'c1', file: 'assets/t3.mp3' }),
      ...defaultTracks(),
    ]
    const props = { ...base, tracks }
    expect(drawn(props, 10).at(-1)).toMatchObject({ type: 'text', lines: ['Title', 'Morning walk'] })
    expect(heard(props)).toEqual(
      expect.arrayContaining([
        { src: 'http://files/p1/audio/track-t2.wav', start: fps * 2, duration: fps },
        { src: 'http://files/p1/assets/t3.mp3', start: 0, duration: fps * 4 },
      ]),
    )
  })

  it('leaves out a removed starting track and an empty added one', () => {
    const tracks = defaultTracks().filter((t) => t.base !== 'caption' && t.base !== 'bgm')
    const props = { ...base, tracks: [track('t1', 'image', { id: 'c1' }), ...tracks] }
    expect(drawn(props, fps).some((n) => n.type === 'text')).toBe(false)
    expect(drawn(props, fps).filter((n) => n.type === 'image').map((n) => (n.type === 'image' ? n.src : ''))).toEqual(['http://files/p1/assets/b1.png'])
    const sounds = heard(props).map((a) => a.src)
    expect(sounds).toContain('http://files/p1/audio/b1.wav')
    expect(sounds).not.toContain('http://files/p1/music/m1.mp3')
  })
})

describe('the export draws many clips on one track', () => {
  const two = track('t1', 'image', { id: 'a', file: 'assets/a.png', fromSec: 0, toSec: 1 }, { id: 'b', file: 'assets/b.png', fromSec: 2, toSec: 3 })
  const props = { ...base, tracks: [two, ...defaultTracks()] }

  it('draws each clip only inside its own span', () => {
    expect([imagesOf(drawn(props, fps / 2), 'a.png').length, imagesOf(drawn(props, fps / 2), 'b.png').length]).toEqual([1, 0])
    expect([imagesOf(drawn(props, fps * 1.5), 'a.png').length, imagesOf(drawn(props, fps * 1.5), 'b.png').length]).toEqual([0, 0])
    expect([imagesOf(drawn(props, fps * 2.5), 'a.png').length, imagesOf(drawn(props, fps * 2.5), 'b.png').length]).toEqual([0, 1])
  })

  it('puts a later clip in front of an earlier one where they overlap', () => {
    const overlap = track('t1', 'image', { id: 'a', file: 'assets/a.png' }, { id: 'b', file: 'assets/b.png' })
    const nodes = drawn({ ...base, tracks: [overlap, ...defaultTracks()] }, fps)
    expect(nodes.at(-1)).toMatchObject({ src: 'http://files/p1/assets/b.png' })
    expect(nodes.at(-2)).toMatchObject({ src: 'http://files/p1/assets/a.png' })
  })

  it('plays two voice clips of one track each in its span', () => {
    const voices = track('t2', 'voice', { id: 'a', file: 'audio/a.wav', fromSec: 0, toSec: 1 }, { id: 'b', file: 'audio/b.wav', fromSec: 2, toSec: 3 })
    expect(heard({ ...base, tracks: [voices, ...defaultTracks()] })).toEqual(
      expect.arrayContaining([
        { src: 'http://files/p1/audio/a.wav', start: 0, duration: fps },
        { src: 'http://files/p1/audio/b.wav', start: fps * 2, duration: fps },
      ]),
    )
  })
})

describe('the keyframes move a clip the same in the preview and the export', () => {
  // The preview and the export both draw `createMainComposition` through `resolveFrame`;
  // what is checked here is that what it draws is the one `valuesAt` says.
  const clip: Clip = {
    ...newClip('image', 'a', { fromSec: 1, toSec: 4 }),
    file: 'assets/k.png',
    w: 0.5,
    keys: {
      x: [{ t: 0, v: 0.2, ease: 'linear' }, { t: 2, v: 0.8, ease: 'linear' }],
      opacity: [{ t: 0, v: 0, ease: 'linear' }, { t: 1, v: 1, ease: 'out' }],
    },
  }
  const props = { ...base, tracks: [{ id: 't1', kind: 'image' as const, clips: [clip] }, ...defaultTracks()] }

  it('draws the picture where and how see-through the values at that second say', () => {
    for (const sec of [1, 1.5, 2, 2.4, 3, 3.9]) {
      const frame = Math.round(sec * fps)
      const v = valuesAt(clip, frame / fps - clip.fromSec)
      const node = drawn(props, frame).filter((n) => n.type === 'image' && n.src.endsWith('k.png')).at(-1)
      expect(node, `at ${sec}s`).toBeDefined()
      // Fully visible is drawn without an opacity.
      expect((node as { opacity?: number }).opacity ?? 1).toBeCloseTo(v.opacity, 5)
      const width = (node as { width: number }).width
      const x = (node as { x: number }).x
      expect(width).toBeCloseTo(v.w * canvas.width, 3)
      expect(x + width / 2).toBeCloseTo(v.x * canvas.width, 3)
    }
  })

  it('does not move at all when a clip has no keys', () => {
    const still = { ...base, tracks: [{ id: 't1', kind: 'image' as const, clips: [{ ...clip, keys: undefined }] }, ...defaultTracks()] }
    const at = (frame: number) => drawn(still, frame).filter((n) => n.type === 'image' && n.src.endsWith('k.png')).at(-1)
    expect(at(fps * 2)).toEqual(at(fps * 3))
  })

  it('moves a clip’s keys with it', () => {
    const moved = { ...clip, fromSec: 2, toSec: 5 }
    const later = { ...base, tracks: [{ id: 't1', kind: 'image' as const, clips: [moved] }, ...defaultTracks()] }
    const at = (p: VideoProps, sec: number) => drawn(p, Math.round(sec * fps)).filter((n) => n.type === 'image' && n.src.endsWith('k.png')).at(-1)
    expect(at(later, 3.5)).toEqual(at(props, 2.5))
  })
})

describe('the export draws a text with its look', () => {
  const at = (clip: Partial<Clip>, frame = 10) => {
    const props = { ...base, tracks: [track('t1', 'text', { id: 'c1', text: 'Morning walk', fromSec: 0, toSec: 2, ...clip }), ...defaultTracks()] }
    return drawn(props, frame)
  }
  const last = (nodes: DrawNode[]) => nodes.at(-1) as unknown as Record<string, unknown>

  it('draws the font, the colour and the shadow the clip says, at its place and size', () => {
    const node = last(at({ look: { font: 'mincho', color: '#FFD84A', back: 'shadow' }, x: 0.3, y: 0.6, w: 1.5 }))
    expect(node).toMatchObject({ type: 'text', lines: ['Morning walk'], font: 'XinemaMincho', color: '#FFD84A', scale: 1.5, x: 0.3 * canvas.width, y: 0.6 * canvas.height })
    expect(node.stroke).toBeDefined()
    expect(node.shadow).toBeDefined()
  })

  it('draws no outline and no shadow when the background is none', () => {
    const node = last(at({ look: { font: 'maru', color: '#FFFFFF', back: 'none' } }))
    expect(node).toMatchObject({ type: 'text', font: 'XinemaMaru' })
    expect(node.stroke).toBeUndefined()
    expect(node.shadow).toBeUndefined()
  })

  it('draws a band behind the text, as wide as the text and the scale', () => {
    const nodes = at({ look: { font: 'gothic', color: '#FFFFFF', back: 'band' }, w: 2 })
    expect(nodes.at(-1)?.type).toBe('text')
    const band = nodes.at(-2) as unknown as { type: string; width: number; height: number }
    expect(band.type).toBe('rect')
    expect(band.width).toBeGreaterThan(0)
    const plain = at({ look: { font: 'gothic', color: '#FFFFFF', back: 'band' }, w: 1 }).at(-2) as unknown as { width: number }
    expect(band.width).toBeCloseTo(plain.width * 2, 3)
  })

  it('draws a text without a look as the start look (a white gothic with a shadow)', () => {
    expect(last(at({}))).toMatchObject({ type: 'text', color: '#FFFFFF' })
  })
})

describe('the export draws the 2D and 3D objects', () => {
  const star = track('o2', 'object2d', { id: 'c1', fromSec: 1, toSec: 3, object: objectOf('object2d', { shape: 'star', color: 'sky' }), x: 0.8, y: 0.145, w: 0.16 })
  const orb = track('o3', 'object3d', { id: 'c1', object: objectOf('object3d', { shape: 'orb', color: 'ochre' }), x: 0.5, y: 0.45, w: 0.9 })
  const paths = (nodes: DrawNode[]) => nodes.filter((n) => n.type === 'path')
  const W = canvas.width

  it('draws a 2D object as one path at the place, size and time the preview shows', () => {
    const props = { ...base, tracks: [star, ...defaultTracks()] }
    const inside = paths(drawn(props, fps * 2))
    expect(inside).toHaveLength(1)
    const side = 0.16 * W
    expect(inside[0]).toMatchObject({ type: 'path', width: side, height: side, viewBox: [100, 100] })
    expect(inside[0]).toMatchObject({ x: 0.8 * W - side / 2, y: 0.145 * canvas.height - side / 2 })
    expect(paths(drawn(props, fps / 2))).toHaveLength(0)
    expect(paths(drawn(props, fps * 3 + 1))).toHaveLength(0)
  })

  it('draws every path of a detailed 2D object, not only the first few', () => {
    const many = { paths: Array.from({ length: 20 }, (_, i) => ({ d: `M${i} ${i}H${i + 50}V${i + 50}H${i}Z`, fill: '#336699' })) }
    const detailed = track('o4', 'object2d', { id: 'c1', object: many })
    expect(paths(drawn({ ...base, tracks: [detailed, ...defaultTracks()] }, fps))).toHaveLength(20)
  })

  it('draws a 2D object kept as a PNG (an SVG drawn into one) as an image of its file', () => {
    const picture = track('o5', 'object2d', { id: 'c1', object: { raster: { file: 'assets/object-aaaa.png', width: 2048, height: 2048 } }, x: 0.5, y: 0.5, w: 0.4 })
    const nodes = drawn({ ...base, tracks: [picture, ...defaultTracks()] }, fps)
    expect(nodes.find((n) => n.type === 'image' && n.src === 'http://files/p1/assets/object-aaaa.png')).toMatchObject({ type: 'image', fit: 'contain' })
  })

  it('draws a 3D object as one model, at the place and size the preview shows, with the frame for its motion', () => {
    const models = (nodes: DrawNode[]) => nodes.filter((n) => n.type === 'model')
    const props = { ...base, tracks: [orb, ...defaultTracks()] }
    const a = models(drawn(props, 5))
    expect(a).toHaveLength(1)
    const side = 0.9 * W
    expect(a[0]).toMatchObject({ type: 'model', src: 'builtin:orb', width: side, height: side, x: 0.5 * W - side / 2, y: 0.45 * canvas.height - side / 2, at: 5 })
    // The same frame draws the same thing; the model's motion follows `at` (xinema plays the clip at it).
    expect(models(drawn(props, 5))).toEqual(a)
    expect(models(drawn(props, 60))[0]).toMatchObject({ src: 'builtin:orb', at: 60 })
  })

  it('draws an object in front of the captions only when the person moved it in front', () => {
    const [scenes, caption, ...rest] = defaultTracks()
    const behind = { ...base, tracks: [scenes, caption, star, ...rest].filter(Boolean) as Track[] }
    const kinds = (props: VideoProps) => drawn(props, fps * 2).map((n) => n.type)
    expect(kinds(behind).at(-1)).toBe('text')
    expect(kinds(behind).at(-2)).toBe('path')
    const front = { ...base, tracks: [star, scenes, caption, ...rest].filter(Boolean) as Track[] }
    expect(kinds(front).at(-1)).toBe('path')
  })

  it('draws a work without objects exactly as before', () => {
    const withTracks = { ...base, tracks: defaultTracks() }
    for (const frame of [0, fps * 2]) expect(paths(drawn(withTracks, frame))).toHaveLength(0)
  })

  it('writes the polygon numbers exactly as toFixed(1) would, also right beside a rounding tie', () => {
    const values = [0, -0, 0.04, -0.04, 0.05, -0.05, 0.95, -0.95, 539.95, 1e9, 1e21, Infinity, Number.NaN]
    for (let k = -20000; k <= 20000; k += 7) for (const d of [0, 1e-12, -1e-12, 1e-9, -1e-9, 0.004, -0.004]) values.push(k / 10 + 0.05 + d)
    for (let i = 0; i < 20000; i++) values.push(Math.sin(i * 12.9898) * 6000)
    for (const v of values) expect(fixed1(v), String(v)).toBe(v.toFixed(1))
  })
})

describe('the preview grabs an object only where it is drawn', () => {
  /** The SVG view box `left top width height`, in the 0 to 100 frame of the paths. */
  const viewOf = (view: string) => view.split(' ').map(Number)
  const flat = (shape: string) => objectOf('object2d', { shape, color: 'cream' }) as Extract<ClipObject, { paths: unknown }>

  it('measures each 2D shape where the export draws its outline, and grabs that outline', () => {
    for (const shape of ['star', 'circle', 'heart', 'arrow']) {
      const art = flat(shape)
      const d = art.paths[0]!.d
      const [left, top, right, bottom] = new Path2D(d).computeTightBounds().map((v) => (v - 50) / 100)
      const box = objectBox(art)
      expect({ shape, left: box.left, top: box.top, right: box.right, bottom: box.bottom }).toEqual({
        shape,
        left: expect.closeTo(left, 3),
        top: expect.closeTo(top, 3),
        right: expect.closeTo(right, 3),
        bottom: expect.closeTo(bottom, 3),
      })
      expect(box.grab.d).toBe(d)
      expect(viewOf(box.grab.view)).toEqual([box.left + 0.5, box.top + 0.5, box.right - box.left, box.bottom - box.top].map((v) => expect.closeTo(v * 100, 1)))
    }
  })

  it('grabs the whole frame of a 3D object, because xinema fits the model into it', () => {
    for (const shape of ['orb', 'cube', 'ring', 'cone'] as const) {
      const box = objectBox(objectOf('object3d', { shape, color: 'cream' }))
      expect([box.left, box.top, box.right, box.bottom]).toEqual([-0.5, -0.5, 0.5, 0.5])
      expect(box.grab).toEqual({ d: 'M0 0H100V100H0Z', view: '0 0 100 100' })
    }
  })})

describe('xinema timeline playback', () => {
  function checkExport(props: VideoProps, boundaries: number[]) {
    const exported: VideoProps = JSON.parse(JSON.stringify(props))
    const output = createMainComposition(exported.fontUrl, exported.format)
    expect(compositionMeta(output, exported)).toEqual(compositionMeta(comp, props))
    const soundAt = (tracks: ReturnType<typeof audioTracks>, f: number) => tracks
      .filter(t => f >= t.start && f < t.start + t.duration)
      .map(t => [t.src, t.volume(f - t.start), t.pan?.(f - t.start)])
    const audio = audioTracks(output, exported)
    const preview = audioTracks(comp, props)
    for (const f of boundaries) {
      expect(resolveFrame(output, exported, f)).toEqual(resolveFrame(comp, props, f))
      expect(soundAt(audio, f)).toEqual(soundAt(preview, f))
    }
  }

  it('keeps old line colours, song switches, stops, fades and ducking at every frame', () => {
    const list = [
      beat('a', 3, { audio: { ...beats[0]!.audio!, durationSec: 2.51 }, caption: [{ text: 'one', color: 'yellow' }, { text: 'two', color: 'red' }],
        bgm: { track: song, fadeIn: true, fadeOut: true } }),
      beat('b', 2, { bgm: { track: { ...song, file: 'music/2.mp3', id: '2' }, gainDb: -9, fadeOut: true } }),
      beat('c', 2, { bgm: null }),
    ]
    const props = { ...base, beats: list }
    expect(drawn(props, 10)).toMatchObject([{ type: 'image' }, { type: 'text',
      lines: [{ text: 'one', color: '#FFE600' }, { text: 'two', color: '#FF1738' }] }])
    const tracks = audioTracks(comp, props).filter(t => t.loop)
    expect(tracks.map(t => [t.src.split('/').at(-1), t.start, t.duration])).toEqual([['m1.mp3', 0, 90], ['2.mp3', 90, 60]])
    musicSegments(list).forEach((s, i) => {
      for (let f = 0; f < s.frames; f++) expect(tracks[i]!.volume(f)).toBeCloseTo(segmentGain(s, f), 8)
    })
    checkExport(props, [0, 1, 75, 89, 90, 91, 149, 150, 151])
  })

  it('shows both edges of a wide photo in the portrait frame', () => {
    const photo = createCanvas(600, 100)
    const paint = photo.getContext('2d')
    paint.fillStyle = 'red'
    paint.fillRect(0, 0, 10, 100)
    paint.fillStyle = 'blue'
    paint.fillRect(590, 0, 10, 100)
    const ctx = createCanvas(canvas.width, canvas.height).getContext('2d')
    for (const x of [0, 1]) {
      const timeline = timelineOf(undefined, beats)
      Object.assign(timeline.tracks.find(t => t.id === 'scenes')!.clips[0]!, { x, keys: undefined })
      const props = { ...base, timeline }
      drawFrame(ctx as unknown as Parameters<typeof drawFrame>[0], comp, props, 0, { image: () => photo, video: () => undefined })
      const pixel = ctx.getImageData(x ? canvas.width - 5 : 5, 300, 1, 1).data
      expect([...pixel]).toEqual(x ? [0, 0, 255, 255] : [255, 0, 0, 255])
    }
  })

  it('moves the main row in front and adds a scene offset just once', () => {
    const timeline = timelineOf(undefined, beats)
    const visual = timeline.tracks.findIndex(row => row.id === 'scenes')
    timeline.tracks.unshift(...timeline.tracks.splice(visual, 1))
    timeline.tracks.push({ id: 'extra', kind: 'image', clips: [
      { ...newClip('image', 'absolute'), file: 'a.png', fromSec: 2.5, lenSec: 1 },
      { ...newClip('image', 'local'), file: 'b.png', scene: 'b2', fromSec: 0.5, lenSec: 1 },
    ] })
    const props = { ...base, timeline }
    const layers = (f: number) => drawn(props, f).map(n => n.type === 'image' ? n.src.split('/').at(-1) : n.type)
    expect(layers(74)).toEqual(['text', 'b2.png'])
    expect(layers(75)).toEqual(['a.png', 'b.png', 'text', 'b2.png'])
    expect(layers(105)).toEqual(layers(74))
    checkExport(props, [59, 60, 74, 75, 104, 105])
  })

  it('keeps overlapping voices to their actual ends and preserves that duration when omitted', () => {
    const list = beats.map(b => ({ ...b, durationSec: 1, holdSec: 1 }))
    const timeline = timelineOf(undefined, list)
    const options = (on: boolean) => videoPropsFor({ id: 'p', ...renderContent(list, timeline, { m1: song },
      { captions: on, voice: on, bgm: on }) }, 'token')
    expect(audioTracks(comp, options(true)).filter(t => !t.loop).map(t => [t.start, t.duration])).toEqual([[0, 45], [30, 45]])
    expect(audioTracks(comp, options(false))).toEqual([])
    expect(drawn(options(false), 30).map(n => n.type)).toEqual(['image'])
    for (const props of [options(true), options(false)]) {
      expect(compositionMeta(comp, props).durationInFrames).toBe(75)
      checkExport(props, [29, 30, 44, 45, 59, 60, 74])
    }
  })

  it('samples motion, colour, effects and stereo from the start of the second scene', () => {
    const timeline = timelineOf(undefined, beats)
    const clip = (id: string) => timeline.tracks.find(t => t.id === id)!.clips[1]!
    const keys = (a: number, b: number) => [{ t: 0, v: a, ease: 'linear' as const }, { t: 1, v: b, ease: 'linear' as const }]
    clip('scenes').keys = { x: keys(0, 1), rot: keys(0, 90), 'push.amount': keys(0, 80) }
    clip('scenes').fx = [{ kind: 'push', amount: 0 }, { kind: 'flow', dir: 'l', amount: 20 }]
    clip('caption').look!.color = '#123456'
    clip('caption').fx = [{ kind: 'glow', amount: 50 }, { kind: 'rise', sec: 1 }, { kind: 'zoom', amount: 150 }]
    clip('voice').keys = { pan: keys(-100, 100), gainDb: keys(-10, 0) }
    clip('voice').fx = [{ kind: 'fade', inSec: 1, outSec: 0 }]
    const props = { ...base, timeline }
    expect(drawn(props, 75)).toMatchObject([
      { type: 'image', rotate: 45, focus: [0.515, 0.5], scale: 1.05 },
      { type: 'text', lines: [{ color: '#123456' }], shadow: { blur: 25 }, opacity: 0.5 },
    ])
    const voice = audioTracks(comp, props).find(t => t.start === 60)!
    expect([0, 15, 30].map(f => voice.pan!(f))).toEqual([-1, 0, 1])
    expect(voice.volume(15)).toBeCloseTo(0.5 * 10 ** (-5 / 20))
    checkExport(props, [59, 60, 61, 75, 90])
  })
})
