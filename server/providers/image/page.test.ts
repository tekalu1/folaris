import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, describe, expect, it } from 'vitest'
import type { DocumentEvidence } from '../../../shared/types'
import { volumeTitle } from '../../../shared/document-title'
import { citedPage, pageTag, preparePage } from './page'

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'docs-page-'))
afterAll(() => fs.rm(dir, { recursive: true, force: true }))

/** A white page with one black line of "text" across 10%..90% of the width at 50%..52% of the height. */
async function blankPage(width = 400, height = 500): Promise<string> {
  const file = path.join(dir, `in-${width}x${height}.png`)
  const line = { input: { create: { width: width * 0.8, height: height * 0.02, channels: 3 as const, background: '#000000' } }, left: width * 0.1, top: height * 0.5 }
  await sharp({ create: { width, height, channels: 3, background: '#ffffff' } }).composite([line]).png().toFile(file)
  return file
}

describe('preparePage', () => {
  it('lays the ink on paper and cuts one strip of ink per quoted line', async () => {
    const image = await blankPage()
    const boxes = [{ x: 0.1, y: 0.5, width: 0.8, height: 0.02 }, { x: 0.1, y: 0.53, width: 0.3, height: 0.02 }] as const
    const scene = await preparePage({ image, boxes, tag: 'T · p. 1', dir, rel: 'assets', name: 'pg' })
    expect(scene).toMatchObject({ file: 'assets/pg.jpg', width: 400, height: 500, tag: 'T · p. 1' })
    expect(scene.marks.map(m => m.ink)).toEqual(['assets/pg-1.png', 'assets/pg-2.png'])

    // The paper is not white, and not one flat colour.
    const { data, info } = await sharp(path.join(dir, 'pg.jpg')).raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => data[(y * info.width + x) * info.channels]!
    const blank = Array.from({ length: 50 }, (_, i) => at(20 + i * 6, 60))
    expect(Math.max(...blank)).toBeLessThan(255)
    expect(new Set(blank).size).toBeGreaterThan(1)
    // The ink is dark.
    expect(at(200, 255)).toBeLessThan(80)

    // A strip covers its box with a little room, and holds the line's ink and nothing else.
    const first = scene.marks[0]!
    expect(first.x).toBeLessThanOrEqual(0.1)
    expect(first.x + first.width).toBeGreaterThanOrEqual(0.9)
    expect(first.y).toBeLessThanOrEqual(0.5)
    expect(first.y + first.height).toBeGreaterThanOrEqual(0.52)
    // Not as far as halfway to the next line.
    expect(first.y + first.height).toBeLessThanOrEqual(0.515 + 0.01)
    const strip = await sharp(path.join(dir, 'pg-1.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const alpha = (x: number, y: number) => strip.data[(y * strip.info.width + x) * 4 + 3]!
    expect(alpha(Math.floor(strip.info.width / 2), Math.floor(strip.info.height / 2))).toBeGreaterThan(200)
    expect(alpha(0, 0)).toBe(0)
  })

  it('makes the same paper for the same name', async () => {
    const image = await blankPage(300, 400)
    const boxes = [{ x: 0.1, y: 0.5, width: 0.8, height: 0.02 }] as const
    await preparePage({ image, boxes, tag: '', dir, rel: 'a', name: 'same' })
    const once = await fs.readFile(path.join(dir, 'same.jpg'))
    await preparePage({ image, boxes, tag: '', dir, rel: 'a', name: 'same' })
    expect(await fs.readFile(path.join(dir, 'same.jpg'))).toEqual(once)
  })

  it('keeps a large page at most 2400 px wide', async () => {
    const image = await blankPage(3000, 3800)
    const scene = await preparePage({ image, boxes: [{ x: 0.1, y: 0.5, width: 0.8, height: 0.02 }], tag: '', dir, rel: 'a', name: 'big' })
    expect(scene.width).toBe(2400)
    expect(scene.height).toBe(3040)
  })
})

describe('the tag', () => {
  it('names the document and the page', () => {
    expect(pageTag(volumeTitle('Astronautics and Aeronautics 1971.pdf'), 256)).toBe('Astronautics and Aeronautics 1971 · p. 256')
    // A short file name reads as the volume, as the project title reads it (`shared/document-title.ts`).
    expect(pageTag(volumeTitle('aa-1971.pdf'), 256)).toBe('Astronautics and Aeronautics 1971 · p. 256')
    expect(volumeTitle('nasa_history_report.PDF')).toBe('NASA History Report')
    expect(volumeTitle('.pdf')).toBe('.pdf')
  })
})

describe('citedPage', () => {
  const evidence = {
    documents: [{ docId: 'd1', attachmentId: 'a', name: 'A.pdf', hash: 'h', pageCount: 3, extractorVersion: 'x' }],
    sources: [
      { id: 'c1', docId: 'd1', page: 2, quote: 'q', verified: true, start: 0, end: 1, pageHash: 'p', boxes: [{ x: 0, y: 0, width: 1, height: 0.1 }] },
      { id: 'c2', docId: 'd9', page: 2, quote: 'q', verified: true, start: 0, end: 1, pageHash: 'p', boxes: [{ x: 0, y: 0, width: 1, height: 0.1 }] },
    ],
  } as unknown as DocumentEvidence

  it('finds the verified quote and its document', () => {
    expect(citedPage(evidence, 'c1')).toMatchObject({ citation: { id: 'c1', page: 2 }, document: { docId: 'd1' } })
  })

  it('finds nothing for an unknown quote, a quote without its document, or no evidence', () => {
    expect(citedPage(evidence, 'c3')).toBeUndefined()
    expect(citedPage(evidence, 'c2')).toBeUndefined()
    expect(citedPage(undefined, 'c1')).toBeUndefined()
    expect(citedPage(evidence, undefined)).toBeUndefined()
  })
})
