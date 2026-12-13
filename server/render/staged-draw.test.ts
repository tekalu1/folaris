import { describe, expect, it } from 'vitest'
import { resolveFrame } from 'xinema'
import type { DrawNode } from 'xinema'
import { createMainComposition } from '../../video/Main'
import { CAPTION_PLATE } from '../../video/Caption'
import type { PageScene } from '../../video/page-layout'
import { staged } from '../../video/stage'
import { FPS } from '../../shared/style'
import type { Beat, VideoProps } from '../../shared/types'

// A document video's scenes as the export draws them: the opening over the first scene, two pages
// for one finding drawn as one picture, and captions over pages on a plate.

const page = (file: string, year: string): PageScene => ({
  file, width: 2400, height: 3100, tag: `Report ${year} · p. 4`, marks: [{ x: 0.1, y: 0.4, width: 0.7, height: 0.013, ink: `${file}.ink.png` }],
})
const [p1, p2] = [page('assets/a.jpg', '1963'), page('assets/b.jpg', '1971')]

function beat(id: string, seconds: number, asset: Partial<Beat['asset']> = {}, text = `${id} said something about the reports.`): Beat {
  return {
    id, kind: 'main', narration: text, caption: [{ text, color: 'white' }],
    asset: { query: id, source: 'page', status: 'ready', file: asset.page?.file ?? `assets/${id}.png`, mediaType: 'image', ...asset },
    audio: { file: `audio/${id}.wav`, durationSec: seconds - 0.5, provider: 'mock', hash: id },
    durationSec: seconds, transitionOut: { type: 'cut', frames: 0 },
  }
}

/** A frame's drawn tree, flattened bottom first. */
function drawn(props: VideoProps, frame: number): DrawNode[] {
  const flat: DrawNode[] = []
  const walk = (node: DrawNode) => {
    if (node.type === 'group') (node.children as readonly DrawNode[]).forEach(walk)
    else flat.push(node)
  }
  resolveFrame(createMainComposition(''), props, frame).forEach(walk)
  return JSON.parse(JSON.stringify(flat)) as DrawNode[]
}
const images = (nodes: DrawNode[]) => nodes.flatMap(n => (n.type === 'image' ? [n.src] : []))
const texts = (nodes: DrawNode[]) => nodes.flatMap(n => (n.type === 'text' ? [JSON.stringify(n.lines)] : []))

describe('a document video', () => {
  // As a script opens: a short question with a picture of its own, then two sentences on two pages for it.
  const question = { ...beat('b0', 2.5, {}, 'Could the reports hold water?'), asset: { ...beat('b0', 2.5).asset, source: 'generated' as const } }
  const beats = staged([question, beat('b1', 5, { page: p1 }), beat('b2', 5, { page: p2 })], [['f1'], ['f1'], ['f1']])
  const props: VideoProps = { beats, fileBase: 'http://files/p1', fontUrl: '' }
  const opening = 2.5 * FPS

  it('opens on the wall of its pages and the question, with no empty frame first', () => {
    const first = drawn(props, 0)
    expect(images(first)).toEqual(expect.arrayContaining(['http://files/p1/assets/a.jpg', 'http://files/p1/assets/b.jpg']))
    expect(texts(first).some(t => t.includes('Could'))).toBe(true)
    // The scene's own caption waits for the opening to end.
    expect(first.some(n => n.type === 'rect' && n.fill === CAPTION_PLATE.fill)).toBe(false)
  })

  it('keeps the question\'s own picture and caption out while the question is all opening', () => {
    const late = drawn(props, opening - 2)
    expect(images(late)).not.toContain('http://files/p1/assets/b0.png')
    expect(texts(late).filter(t => t.includes('Could'))).toHaveLength(1)
  })

  it('shows a long first sentence once: the opening takes its whole scene, and its caption never follows', () => {
    const said = 'In the reports, one account says the surface may hold water deep below the craters.'
    const long = { ...beat('b0', 6, {}, said), asset: { ...beat('b0', 6).asset, source: 'generated' as const } }
    const props: VideoProps = { beats: staged([long, beat('b1', 5, { page: p1 }), beat('b2', 5, { page: p2 })], [['f1'], ['f1'], ['f1']]), fileBase: 'http://files/p1', fontUrl: '' }
    // The opening's words are one node a word; the caption would carry the sentence in one.
    for (let frame = 0; frame < 6 * FPS; frame += 3) {
      const nodes = drawn(props, frame)
      expect(texts(nodes).some(t => t.includes('hold water deep')), `frame ${frame}`).toBe(false)
      expect(images(nodes), `frame ${frame}`).not.toContain('http://files/p1/assets/b0.png')
    }
    for (const frame of [FPS, 6 * FPS - 2]) expect(texts(drawn(props, frame)).some(t => t.includes('craters.')), `frame ${frame}`).toBe(true)
    expect(texts(drawn(props, 6 * FPS + 5)).some(t => t.includes('craters.'))).toBe(false)
  })

  it('then shows both pages of the pair at once, the caption on its plate between them', () => {
    for (const frame of [opening + 5, opening + 5 * FPS + 5, opening + 10 * FPS - 2]) {
      const nodes = drawn(props, frame)
      const pages = images(nodes).filter(src => !src.endsWith('.ink.png'))
      expect(pages, `frame ${frame}`).toEqual(expect.arrayContaining(['http://files/p1/assets/a.jpg', 'http://files/p1/assets/b.jpg']))
      const plate = nodes.findIndex(n => n.type === 'rect' && n.fill === CAPTION_PLATE.fill)
      const caption = nodes.findIndex(n => n.type === 'text' && JSON.stringify(n.lines).includes('said something'))
      expect(plate, `frame ${frame}`).toBeGreaterThanOrEqual(0)
      expect(caption).toBeGreaterThan(plate)
    }
  })

  it('draws a video without pages as before: no opening, no plate', () => {
    const plain = [beat('b1', 5), beat('b2', 5)].map(b => ({ ...b, asset: { ...b.asset, source: 'generated' as const } }))
    const props = { beats: staged(plain, [['f1'], ['f1']]), fileBase: 'http://files/p1', fontUrl: '' }
    expect(props.beats).toEqual(plain)
    for (const frame of [0, 20, 5 * FPS + 20]) {
      const nodes = drawn(props, frame)
      expect(nodes.some(n => n.type === 'rect' && n.fill === CAPTION_PLATE.fill)).toBe(false)
    }
    expect(images(drawn(props, 0))).toEqual(['http://files/p1/assets/b1.png'])
  })
})
