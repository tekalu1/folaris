import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mixAudio } from 'xinema/node'
import { createMainComposition } from '../../video/Main'
import { audioOptions, isVoice, playback } from '../../shared/clip-playback'
import { AUDIO, canvasOf } from '../../shared/style'
import type { Beat, MusicTrack, VideoProps } from '../../shared/types'
import { ffmpegPath, runFfmpeg } from '../lib/ffmpeg'
import { encodeWav } from '../lib/wav'
import { fileLoudness, levelMix, voiceLevels } from './loudness'

// How loud an export is (loudness.ts): two voices made 10 dB apart play
// within 1 LU of each other, the BGM stays well under them, and the whole
// export is at AUDIO.exportLufs (±1) with no true peak over AUDIO.exportPeakDb,
// measured on the AAC sound the export writes.

const canDecode = !!ffmpegPath()
const rate = AUDIO.sampleRate
const fps = canvasOf().fps

/**
 * Speech-like sound peaking at `peak`: noise kept under about 3 kHz (as a voice
 * is, and as the AAC encode keeps it whole) in syllables, about 4 a second.
 */
function speech(seconds: number, peak: number, seed: number): Float32Array {
  let state = seed >>> 0
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
  const out = new Float32Array(Math.round(seconds * rate))
  const syllable = Math.round(rate * 0.25)
  const voiced = Math.round(rate * 0.17)
  const smooth = 1 - Math.exp((-2 * Math.PI * 3000) / rate)
  let low = 0
  let lower = 0
  let top = 0
  for (let i = 0; i < out.length; i++) {
    low += smooth * (random() - 0.5 - low)
    lower += smooth * (low - lower)
    const at = i % syllable
    // A short hard sound in each syllable (a consonant), so the peaks stand well over the loudness as speech's do.
    const onset = at >= rate * 0.04 && at < rate * 0.045 ? 2.2 : 1
    out[i] = at < voiced ? Math.min(1, 2 * Math.sin((Math.PI * at) / voiced)) * lower * onset : 0
    top = Math.max(top, Math.abs(out[i]!))
  }
  return out.map((v) => (v / top) * peak)
}

/** A held chord. */
function chord(seconds: number, amplitude: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * rate))
  for (let i = 0; i < out.length; i++) {
    const t = i / rate
    out[i] = (amplitude / 3) * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t))
  }
  return out
}

const song: MusicTrack = { id: 'm1', file: 'music/bgm.wav', title: 'Chord', source: 'generated', credit: 'AI Generated' }

function beat(id: string, seconds: number, voice?: string): Beat {
  return {
    id,
    kind: 'main',
    narration: id,
    caption: [{ text: id, color: 'white' }],
    asset: { query: id, source: 'generated', status: 'ready', file: `assets/${id}.png`, mediaType: 'image' },
    ...(voice ? { audio: { file: voice, durationSec: seconds - 0.5, provider: 'mock' as const, hash: id } } : {}),
    durationSec: seconds,
    transitionOut: { type: 'cut', frames: 0 },
  }
}

let dir = ''
const voiceSec = 2.5
/** How far apart the two voices are made (dB): more than the voice models this app has used (about 8). */
const apart = 10
const at = (file: string) => path.join(dir, file)

beforeAll(async () => {
  if (!canDecode) return
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xd-loudness-'))
  await fs.mkdir(at('audio'), { recursive: true })
  await fs.mkdir(at('music'), { recursive: true })
  // The same speech 12 dB apart, as two voice models may read it.
  await fs.writeFile(at('audio/quiet.wav'), encodeWav(speech(voiceSec, 0.9 * 10 ** (-apart / 20), 1), rate))
  await fs.writeFile(at('audio/loud.wav'), encodeWav(speech(voiceSec, 0.9, 1), rate))
  await fs.writeFile(at('music/bgm.wav'), encodeWav(chord(12, 0.5), rate))
})

afterAll(async () => {
  if (dir) await fs.rm(dir, { recursive: true, force: true })
})

/** A video of a quiet voice, a loud one, then a scene with only the BGM. */
function video(): VideoProps {
  const beats = [beat('b1', voiceSec + 0.5, 'audio/quiet.wav'), beat('b2', voiceSec + 0.5, 'audio/loud.wav'), beat('b3', 2)]
  beats[0] = { ...beats[0]!, bgm: { track: song } }
  return { beats, fileBase: dir.replace(/\\/g, '/'), fontUrl: '' }
}

/** Loudness of `seconds` of `file` from `from` (s). */
async function partLoudness(file: string, from: number, seconds: number, name: string) {
  const part = at(`${name}.wav`)
  await runFfmpeg(['-y', '-ss', from.toFixed(3), '-t', seconds.toFixed(3), '-i', file, '-c:a', 'pcm_f32le', part], 60_000)
  return fileLoudness(part)
}

describe('the voice levelling plays only on narration', () => {
  it('moves a scene voice by its level, and never the BGM', () => {
    const props = { ...video(), fileBase: 'http://files/p1' }
    const plan = playback(props, fps)
    const voice = plan.spans.find(isVoice)!
    const bgm = plan.spans.find((s) => s.track.kind === 'sound' && s.track.soundKind === 'bgm')!
    const level = (span: typeof voice, db: number) => audioOptions(span, plan.voices, fps, 0, db).volume(10)
    expect(level(voice, 6) / level(voice, 0)).toBeCloseTo(10 ** (6 / 20), 5)
    expect(level(bgm, 6)).toBe(level(bgm, 0))
  })
})

describe.skipIf(!canDecode)('an export is as loud whichever voice spoke', () => {
  it('measures each voice and brings it to the narration level', async () => {
    const levels = await voiceLevels(video(), at)
    expect(Object.keys(levels).sort()).toEqual(['audio/loud.wav', 'audio/quiet.wav'])
    const quiet = await fileLoudness(at('audio/quiet.wav'))
    expect(levels['audio/quiet.wav']).toBeCloseTo(AUDIO.voiceLufs - quiet.lufs, 0)
    expect(levels['audio/quiet.wav']! - levels['audio/loud.wav']!).toBeCloseTo(apart, 0)
  })

  it('moves a voice it cannot measure as the others, and nothing when it can measure none', async () => {
    const props = video()
    props.beats.push(beat('b4', 2, 'audio/missing.wav'))
    const levels = await voiceLevels(props, at)
    expect([levels['audio/quiet.wav'], levels['audio/loud.wav']]).toContain(levels['audio/missing.wav'])
    expect(await voiceLevels(props, (file) => at(`gone/${file}`))).toEqual({})
  })

  it('exports at the export loudness, voices even, BGM under them, peaks under the ceiling', async () => {
    const props = video()
    const voiceLevelDb = await voiceLevels(props, at)
    const comp = createMainComposition('')
    const wav = at('mix.wav')
    const { before, after, gainDb } = await levelMix(await mixAudio(comp, { ...props, voiceLevelDb }), wav)
    expect(Math.abs(after.lufs - AUDIO.exportLufs)).toBeLessThanOrEqual(0.3)
    // The gain alone would have pushed the peaks over the ceiling: the limiter held them.
    expect(before.peakDb + gainDb).toBeGreaterThan(AUDIO.exportPeakDb)

    // The export puts the sound in as AAC; measure what a viewer hears.
    const aac = at('mix.m4a')
    await runFfmpeg(['-y', '-i', wav, '-c:a', 'aac', aac], 60_000)
    const whole = await fileLoudness(aac)
    expect(Math.abs(whole.lufs - AUDIO.exportLufs)).toBeLessThanOrEqual(1)
    expect(whole.peakDb).toBeLessThanOrEqual(AUDIO.exportPeakDb)

    const plan = playback(props, fps)
    const voices = plan.spans.filter(isVoice).map((s) => ({ from: s.from / fps, seconds: s.beat!.audio!.durationSec }))
    const quiet = await partLoudness(aac, voices[0]!.from, voices[0]!.seconds, 'part-quiet')
    const loud = await partLoudness(aac, voices[1]!.from, voices[1]!.seconds, 'part-loud')
    const songOnly = await partLoudness(aac, (plan.frames - 2 * fps) / fps + 0.5, 1.2, 'part-bgm')
    expect(Math.abs(quiet.lufs - loud.lufs)).toBeLessThanOrEqual(1)
    expect(Math.min(quiet.lufs, loud.lufs) - songOnly.lufs).toBeGreaterThanOrEqual(6)
  })
})
