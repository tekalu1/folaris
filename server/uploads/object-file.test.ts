import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readObjectUpload, svgObject } from './object-file'

describe('files uploaded as 2D / 3D objects', () => {
  let dir = ''
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'object-file-'))
  })
  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })
  const put = async (name: string, bytes: Buffer | string): Promise<string> => {
    const file = path.join(dir, name)
    await fs.writeFile(file, bytes)
    return file
  }

  it('keeps the drawing of an SVG, dropping scripts, handlers, foreign documents and outside references', async () => {
    const made = await svgObject(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60" viewBox="0 0 100 60" onload="x()">' +
        '<script>alert(1)</script><defs><clipPath id="c"><rect width="50" height="50"/></clipPath></defs>' +
        '<style>@import url("https://evil.example/a.css"); .a{opacity:.3;background:url(https://evil.example/a.png)}</style>' +
        '<g transform="translate(10 10)" opacity="0.5" clip-path="url(#c)"><circle cx="20" cy="20" r="10" fill="#ff0000"/>' +
        '<line x1="0" y1="0" x2="10" y2="10" stroke="#00ff00" fill="none" onclick="y()"/></g>' +
        '<image href="https://evil.example/x.png"/><use href="https://evil.example/a.svg#b"/><foreignObject><div>hi</div></foreignObject></svg>',
    )
    expect(made.text).toMatch(/<g transform="translate\(10 10\)" opacity="0.5" clip-path="url\(#c\)">/)
    expect(made.text).toMatch(/<line [^>]*stroke="#00ff00"/)
    expect(made.text).toMatch(/<clipPath id="c">/)
    expect(made.text).toMatch(/background:none/)
    expect(made.text).not.toMatch(/script|evil|onload|onclick|foreignObject|@import/i)
    expect(made.width).toBe(2048)
    expect(Math.round((made.height / made.width) * 1000)).toBe(600)
    expect(made.png.subarray(1, 4).toString('ascii')).toBe('PNG')
  })

  it('reads an SVG upload into the sanitized drawing (source) and a PNG (picture)', async () => {
    const read = await readObjectUpload(
      await put('s.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#336699"/></svg>'),
      's.svg',
      'object2d',
    )
    expect(read.format).toBe('svg')
    expect(read.svg).toMatch(/^<svg/)
    expect(read.art).toEqual({ raster: { file: '', width: 2048, height: 1024 } })
    expect(read.png?.subarray(1, 4).toString('ascii')).toBe('PNG')
  })

  it('draws a detailed SVG with more shapes than an AI take, and an SVG that only has a viewBox', async () => {
    const many = Array.from({ length: 40 }, (_, i) => `<rect x="${i}" y="${i}" width="30" height="30" fill="#336699"/>`).join('')
    const made = await svgObject(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">${many}</svg>`)
    expect(made.text.match(/<rect/g)).toHaveLength(40)
    const boxed = await svgObject('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 100"><rect width="50" height="100" fill="#000"/></svg>')
    expect([boxed.width, boxed.height]).toEqual([1024, 2048])
  })

  it('keeps only the solid object when asked: the background panel and the sketch lines go', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" fill="none" viewBox="0 0 100 100">' +
      '<defs><clipPath id="c"><rect width="60" height="60"/></clipPath></defs>' +
      '<rect x="10" width="80" height="100" fill="#fff" fill-opacity=".6"/>' +
      '<g clip-path="url(#c)"><path d="M10 10h20v20z" fill="#fff"/><path d="M1 1l2 2" stroke="#fff" stroke-opacity=".5"/></g></svg>'
    const made = await svgObject(svg, { solidOnly: true })
    expect(made.text).toContain('fill="#fff"')
    expect(made.text).toMatch(/<clipPath/)
    expect(made.text).not.toContain('fill-opacity')
    expect(made.text).not.toContain('stroke-opacity')
    expect(made.text.match(/<rect/g)).toHaveLength(1)
    const whole = await svgObject(svg)
    expect(whole.text).toContain('fill-opacity=".6"')
    expect(whole.text).toContain('stroke-opacity=".5"')
  })

  it('keeps a drawing made only of lines instead of emptying it', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" fill="none" viewBox="0 0 100 100">' +
      '<path d="M10 10L90 90" stroke="#000"/><circle cx="50" cy="50" r="10" stroke="#000"/></svg>'
    const made = await svgObject(svg, { solidOnly: true })
    expect(made.text).toContain('stroke="#000"')
    expect(made.text.match(/<path/g) ?? []).toHaveLength(1)
    expect(made.text.match(/<circle/g) ?? []).toHaveLength(1)
  })

  it('keeps a shape that inherits its fill from a parent group or a style', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" fill="none" viewBox="0 0 100 100">' +
      '<rect x="80" y="80" width="10" height="10" fill="#336699"/>' +
      '<g fill="#000"><path d="M10 10h20v20z" stroke="#fff"/></g>' +
      '<g style="fill:#fff"><path d="M40 40h20v20z" stroke="#000"/></g>' +
      '<g fill="none"><path d="M1 1l2 2" stroke="#fff"/></g></svg>'
    const made = await svgObject(svg, { solidOnly: true })
    expect(made.text.match(/<path/g) ?? []).toHaveLength(2)
  })

  it('refuses an absurd SVG by size and by the number of elements, and a file that is not an SVG', async () => {
    const many = Array.from({ length: 20_001 }, () => '<rect width="1" height="1"/>').join('')
    await expect(svgObject(`<svg>${many}</svg>`)).rejects.toThrow(/Too many SVG elements/)
    await expect(svgObject(`<svg>${'x'.repeat(8_000_000)}</svg>`)).rejects.toThrow(/too large/)
    await expect(svgObject('<html></html>')).rejects.toThrow(/Invalid SVG/)
  })

  it('refuses a wrong kind for the track, an empty file and a too-large file', async () => {
    await expect(readObjectUpload(await put('a.txt', 'x'), 'a.txt', 'object2d')).rejects.toThrow(/SVG or transparent PNG/)
    await expect(readObjectUpload(await put('a.svg', 'x'), 'a.glb', 'object3d')).rejects.toThrow(/GLB version 2|Invalid GLB/)
    await expect(readObjectUpload(await put('empty.svg', ''), 'empty.svg', 'object2d')).rejects.toThrow(/Empty/)
    await expect(readObjectUpload(await put('big.glb', Buffer.alloc(20_000_001)), 'big.glb', 'object3d')).rejects.toThrow(/too large/)
    await expect(readObjectUpload(await put('s.svg', '<svg><rect width="5" height="5"/></svg>'), 's.svg', 'object3d')).rejects.toThrow(/GLB or glTF/)
  })

  it('refuses a glTF that points outside the file', async () => {
    const gltf = JSON.stringify({ asset: { version: '2.0' }, buffers: [{ byteLength: 4, uri: 'https://evil.example/a.bin' }] })
    await expect(readObjectUpload(await put('x.gltf', gltf), 'x.gltf', 'object3d')).rejects.toThrow(/External/)
  })
})
