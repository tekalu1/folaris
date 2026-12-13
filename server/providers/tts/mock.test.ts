import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { estimateDurationSec } from '../../../shared/style'
import { probeDurationSec } from '../../lib/ffmpeg'
import { mockTts } from './mock'

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-tts-'))

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('mock tts', () => {
  it('writes a real MP3, the same kind of file a real voice is', async () => {
    const text = 'Mock voice.'
    const out = path.join(dir, 'a.mp3')
    const audio = await mockTts.synthesize(text, { provider: 'mock', speed: 1 }, out)

    const buf = await fs.readFile(out)
    // Not a WAV: no RIFF header, and ffprobe reads it as the compressed file.
    expect(buf.toString('ascii', 0, 4)).not.toBe('RIFF')
    expect(buf.length).toBeGreaterThan(0)
    expect(mockTts.ext).toBe('mp3')
    const durationSec = await probeDurationSec(out)
    expect(durationSec).toBeCloseTo(estimateDurationSec(text), 1)
    expect(audio.durationSec).toBeCloseTo(durationSec, 1)
    expect(audio.provider).toBe('mock')
    expect(audio.hash).toHaveLength(16)
  })

  it('returns word timings that cover the whole clip in order', async () => {
    const text = 'One. Two. Three.'
    const audio = await mockTts.synthesize(
      text,
      { provider: 'mock', speed: 1 },
      path.join(dir, 'b.mp3'),
    )
    const words = audio.words ?? []
    expect(words.length).toBeGreaterThan(1)
    expect(words[0].start).toBeCloseTo(0, 3)
    expect(words[words.length - 1].end).toBeCloseTo(audio.durationSec, 1)
    for (let i = 1; i < words.length; i++) {
      expect(words[i].start).toBeGreaterThanOrEqual(words[i - 1].start)
    }
  })

  it('speaks faster when speed is raised', async () => {
    const text = 'Repeat sentence.'
    const slow = await mockTts.synthesize(text, { provider: 'mock', speed: 1 }, path.join(dir, 'c.mp3'))
    const fast = await mockTts.synthesize(text, { provider: 'mock', speed: 1.5 }, path.join(dir, 'd.mp3'))
    expect(fast.durationSec).toBeLessThan(slow.durationSec)
  })

  it('offers English preview voices', async () => {
    const voices = await mockTts.voices()
    expect(voices.length).toBeGreaterThan(0)
    expect(voices[0].language).toBe('en')
  })
})
