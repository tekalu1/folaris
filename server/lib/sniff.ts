/** Detects an image type from its magic bytes (providers do not always say). */
export function sniffImageExt(buf: Buffer): '.png' | '.jpg' | '.webp' | '.gif' | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return '.png'
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg'
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return '.webp'
  }
  if (buf.length >= 6 && buf.toString('ascii', 0, 3) === 'GIF') return '.gif'
  return null
}

/**
 * The pixel size out of an image's own header, or null when it cannot be read.
 *
 * A general image search says nothing reliable about size, and a 246×438
 * thumbnail blown up to 1080×1920 is mush. Decoding is not needed — PNG, JPEG
 * and WebP all carry the dimensions in the first few hundred bytes.
 */
export function imageSize(buf: Buffer): { width: number; height: number } | null {
  if (sniffImageExt(buf) === '.png' && buf.length >= 24) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let at = 2
    while (at + 9 < buf.length) {
      if (buf[at] !== 0xff) {
        at += 1
        continue
      }
      const marker = buf[at + 1]
      // SOF0–SOF15 carry the size; DHT / JPG / DAC share the range and do not.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: buf.readUInt16BE(at + 5), width: buf.readUInt16BE(at + 7) }
      }
      at += 2 + buf.readUInt16BE(at + 2)
    }
    return null
  }
  if (sniffImageExt(buf) === '.webp' && buf.length >= 30) {
    const kind = buf.toString('ascii', 12, 16)
    // VP8X (extended) and VP8L (lossless) spell the size out differently from
    // the plain lossy VP8 chunk.
    if (kind === 'VP8X') {
      return {
        width: (buf.readUIntLE(24, 3) & 0xffffff) + 1,
        height: (buf.readUIntLE(27, 3) & 0xffffff) + 1,
      }
    }
    if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
    if (kind === 'VP8L') {
      const bits = buf.readUInt32LE(21)
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
    }
  }
  return null
}
