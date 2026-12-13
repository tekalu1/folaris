import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import sharp from 'sharp'
import { afterAll, describe, expect, it } from 'vitest'
import { clipFilterArgs } from './lib/clip'
import { cropFileToFormat, cropKept, croppedSize } from './lib/crop'
import { imageSize } from './lib/sniff'

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-crop-'))
afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

function jpegSize(bytes: Buffer): { width: number; height: number } {
  let at = 2
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) {
      at += 1
      continue
    }
    const marker = bytes[at + 1]
    const length = bytes.readUInt16BE(at + 2)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) }
    }
    at += 2 + length
  }
  throw new Error('not a JPEG')
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(body.length, 0)
  head.write(type, 4, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0)
  return Buffer.concat([head, body, crc])
}

async function stripes(name: string, width: number, height: number): Promise<string> {
  const rows = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y++) {
    const start = y * (1 + width * 3) + 1
    for (let x = 0; x < width; x++) rows[start + x * 3 + (y < height / 2 ? 0 : 2)] = 255
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // 8 bit
  ihdr[9] = 2 // truecolour
  const file = path.join(dir, `${name}.png`)
  await fs.writeFile(
    file,
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', zlib.deflateSync(rows)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  )
  return file
}

// Decode every row independently of the PNG filters chosen by a particular ffmpeg build.
async function redShare(jpg: string): Promise<number> {
  const { data, info } = await sharp(jpg).raw().toBuffer({ resolveWithObject: true })
  let red = 0
  for (let y = 0; y < info.height; y++) {
    const at = (y * info.width + Math.floor(info.width / 2)) * info.channels
    if (data[at] > data[at + 2]) red++
  }
  return red / info.height
}

describe('croppedSize', () => {
  it('says what is left of a picture once the frame is filled', () => {
    expect(croppedSize(1080, 1920)).toEqual({ width: 1080, height: 1920 })
    expect(croppedSize(1920, 2560)).toEqual({ width: 1440, height: 2560 })
    expect(croppedSize(1080, 3000)).toEqual({ width: 1080, height: 1920 })
    expect(croppedSize(0, 100)).toEqual({ width: 0, height: 0 })
  })

  it('follows the work format, and a work without one is 9:16', () => {
    expect(croppedSize(1080, 1920, undefined)).toEqual(croppedSize(1080, 1920, '9:16'))
    expect(croppedSize(1920, 2560, '16:9')).toEqual({ width: 1920, height: 1080 })
    expect(croppedSize(1920, 2560, '1:1')).toEqual({ width: 1920, height: 1920 })
    expect(croppedSize(1600, 2400, '4:5')).toEqual({ width: 1600, height: 2000 })
    expect(cropKept(1920, 1080, '16:9')).toBe(1)
    expect(cropKept(1920, 1080, '9:16')).toBeCloseTo(0.316, 3)
  })

  it('agrees with the share cropKept reports', () => {
    const kept = croppedSize(4000, 3000)
    expect(kept.width / kept.height).toBeCloseTo(9 / 16, 3)
    expect(cropKept(4000, 3000)).toBeCloseTo(0.422, 3)
  })
})

describe('clipFilterArgs', () => {
  it('cuts a background video to two thirds of the work canvas, 720×1280 for a work without a format', () => {
    expect(clipFilterArgs()[1]).toContain('scale=720:1280')
    expect(clipFilterArgs('9:16')).toEqual(clipFilterArgs())
    expect(clipFilterArgs('16:9')[1]).toContain('scale=1280:720')
    expect(clipFilterArgs('1:1')[1]).toContain('crop=720:720')
    expect(clipFilterArgs('4:5')[3]).toBe('720:900')
  })
})

describe('imageSize', () => {
  it('reads the size out of a PNG and a JPEG header', async () => {
    expect(imageSize(await fs.readFile(await stripes('size', 640, 480)))).toEqual({
      width: 640,
      height: 480,
    })
    expect(imageSize(Buffer.from('not an image'))).toBeNull()
  })

  it('reads a JPEG too', async () => {
    const file = await stripes('as-jpeg', 320, 240)
    await cropFileToFormat(file)
    const bytes = await fs.readFile(file)
    expect(bytes.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]))
    expect(imageSize(bytes)).toEqual(jpegSize(bytes))
  }, 60_000)
})

describe('cropFileToFormat', () => {
  it('leaves a file it cannot read alone', async () => {
    await expect(cropFileToFormat(path.join(dir, 'nothing.jpg'))).resolves.toBeUndefined()
  })

  it('cuts a picture down to the 16:9 of a 16:9 work', async () => {
    const file = await stripes('tall-for-wide', 1200, 1600)
    await cropFileToFormat(file, '16:9')
    expect(jpegSize(await fs.readFile(file))).toEqual({ width: 1200, height: 674 })
  }, 60_000)

  it('cuts to 1:1 and 4:5 too', async () => {
    const square = await stripes('for-square', 1600, 1200)
    await cropFileToFormat(square, '1:1')
    expect(jpegSize(await fs.readFile(square))).toEqual({ width: 1200, height: 1200 })
    const four5 = await stripes('for-4x5', 1600, 1200)
    await cropFileToFormat(four5, '4:5')
    expect(jpegSize(await fs.readFile(four5))).toEqual({ width: 960, height: 1200 })
  }, 60_000)

  it('cuts a picture found on the web down to 9:16', async () => {
    const file = await stripes('wide', 1600, 1200)
    await cropFileToFormat(file)
    const cropped = jpegSize(await fs.readFile(file))
    expect(cropped.height).toBe(1200)
    expect(cropped.width / cropped.height).toBeCloseTo(9 / 16, 2)
  }, 60_000)

  it('keeps the upper part when it has to cut the height', async () => {
    const file = await stripes('tall', 900, 2400)
    await cropFileToFormat(file)
    expect(jpegSize(await fs.readFile(file))).toEqual({ width: 900, height: 1600 })
    expect(await redShare(file)).toBeGreaterThan(0.57)
  }, 60_000)
})
