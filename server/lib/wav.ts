/** Tiny WAV helpers. The server never shells out to ffmpeg for these. */

function wavHeader(dataBytes: number, sampleRate: number, channels = 1): Buffer {
  const buf = Buffer.alloc(44)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(channels, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * channels * 2, 28)
  buf.writeUInt16LE(channels * 2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataBytes, 40)
  return buf
}

/** Wraps raw signed 16-bit little-endian PCM in a WAV container. */
function wavFromPcm16(pcm: Buffer, sampleRate: number, channels = 1): Buffer {
  return Buffer.concat([wavHeader(pcm.length, sampleRate, channels), pcm])
}

/** Builds a WAV from floats in -1..1. */
export function encodeWav(samples: Float32Array, sampleRate: number): Buffer {
  const pcm = Buffer.alloc(samples.length * 2)
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]))
    pcm.writeInt16LE(Math.round(v * 32767), i * 2)
  }
  return wavFromPcm16(pcm, sampleRate)
}

export interface WavInfo {
  sampleRate: number
  channels: number
  bitsPerSample: number
  dataBytes: number
  durationSec: number
}

/**
 * Reads a WAV header. The real audio length is the source of truth for a beat's
 * duration — never the length the provider claims.
 */
export function readWavInfo(buf: Buffer): WavInfo {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') {
    throw new Error('not a WAV file')
  }
  let offset = 12
  let sampleRate = 0
  let channels = 1
  let bitsPerSample = 16
  let dataBytes = 0
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(offset + 10)
      sampleRate = buf.readUInt32LE(offset + 12)
      bitsPerSample = buf.readUInt16LE(offset + 22)
    } else if (id === 'data') {
      dataBytes = Math.min(size, buf.length - offset - 8)
      break
    }
    offset += 8 + size + (size % 2)
  }
  if (!sampleRate) throw new Error('WAV has no fmt chunk')
  const bytesPerFrame = (bitsPerSample / 8) * channels
  return {
    sampleRate,
    channels,
    bitsPerSample,
    dataBytes,
    durationSec: bytesPerFrame > 0 ? dataBytes / bytesPerFrame / sampleRate : 0,
  }
}
