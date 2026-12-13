import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Voice, VoiceSetting } from '../../../shared/types'
import { AUDIO, estimateDurationSec } from '../../../shared/style'
import { alignWords } from '../../lib/align'
import { hashNarration } from '../../lib/beats'
import { runFfmpeg } from '../../lib/ffmpeg'
import { encodeWav, readWavInfo } from '../../lib/wav'
import type { SynthesizedAudio, TtsProvider } from '../index'
import { ensureDir } from '../../lib/ensure-dir'

export const mockTts: TtsProvider = {
  name: 'mock',
  // A real voice is MP3, and the mock stands in for it everywhere:
  // writing WAV here would make every fresh work look like an old one and
  // start the WAV tidy-up on each open.
  ext: 'mp3',

  async voices(): Promise<Voice[]> {
    return [
      { id: 'mock-a', name: 'Sample voice A', description: 'Preview tone', language: 'en' },
      { id: 'mock-b', name: 'Sample voice B', description: 'Preview tone', language: 'en' },
    ]
  },

  async synthesize(text, voice: VoiceSetting, outFile): Promise<SynthesizedAudio> {
    const targetSec = Math.max(0.4, estimateDurationSec(text, voice.speed))
    const rate = AUDIO.sampleRate
    const n = Math.round(targetSec * rate)
    const samples = new Float32Array(n)
    // A quiet, slightly wobbling tone: loud enough to check timing, never loud
    // enough to be mistaken for a real voice.
    const base = voice.voiceId === 'mock-b' ? 196 : 233
    for (let i = 0; i < n; i++) {
      const t = i / rate
      const env = Math.min(1, t / 0.05) * Math.min(1, (targetSec - t) / 0.08)
      const wobble = 1 + 0.02 * Math.sin(2 * Math.PI * 5.5 * t)
      samples[i] = 0.06 * env * Math.sin(2 * Math.PI * base * wobble * t)
    }

    const wav = encodeWav(samples, rate)
    await ensureDir(path.dirname(outFile))
    // Encode through ffmpeg, as the real provider's MP3 answer is: the tone is
    // made as PCM, then written as the compressed file the rest of the app
    // reads. The WAV is a temporary file, removed whatever happens.
    const temp = `${outFile}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.part.wav`
    try {
      await fs.writeFile(temp, wav)
      await runFfmpeg([
        '-y', '-i', temp,
        '-ar', String(rate), '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '96k',
        outFile,
      ])
    } finally {
      await fs.rm(temp, { force: true }).catch(() => {})
    }

    // The real length of the file is the source of truth, as for a real voice.
    const durationSec = readWavInfo(wav).durationSec

    return {
      file: outFile,
      durationSec: Math.round(durationSec * 1000) / 1000,
      words: alignWords(text, [{ text, start: 0, end: durationSec }], durationSec),
      provider: 'mock',
      hash: hashNarration(text, voice),
      costUsd: 0,
    }
  },
}
