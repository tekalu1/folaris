import { spawn } from 'node:child_process'
import type { MixedAudio } from 'xinema/node'
import { isVoice, playback } from '../../shared/clip-playback'
import { AUDIO } from '../../shared/style'
import type { VideoProps } from '../../shared/types'
import { ffmpegTool } from '../lib/ffmpeg'

/*
 * How loud an export is, in two steps.
 *
 * 1. Each scene's voice, before anything is drawn: measured from its file and
 *    moved to `AUDIO.voiceLufs` (`voiceLevels`, played by `audioOptions`).
 *    Voice models, and takes of one model, speak at different levels and the
 *    files are kept as they came; so the narration, and how far it stands
 *    above the BGM and its ducking, is the same whichever voice spoke, in a
 *    work made today or one made before this existed. The work's and the
 *    scene's own gains still go on top.
 * 2. The whole mix, once: one gain to `AUDIO.exportLufs` and a look-ahead
 *    limiter for the peaks that gain pushes past `AUDIO.exportPeakDb`
 *    (`levelMix`). One gain keeps the balance the mix has.
 */

/** How far one voice is moved (dB). A file further off than this is more likely broken than quiet. */
const VOICE_REACH_DB = 12
/** The most the whole mix is lifted (dB): a nearly silent export is not lifted into its noise. */
const MIX_LIFT_DB = 20
/** Room under `AUDIO.exportPeakDb` for the AAC encode after this, which pushes some peaks up a little. */
const ENCODE_MARGIN_DB = 1
/** The limiter looks at the sound at 4 times its rate, so it holds the peaks between the samples too (true peak). */
const OVERSAMPLE = 4
/** ffmpeg's loudness for silence (the absolute gate of EBU R128). */
const SILENT_LUFS = -70
/** A mono file plays at full level in both ears (xinema opens it with `pan`): 3 dB louder than it measures. */
const DUAL_MONO_DB = 10 * Math.log10(2)
const MEASURED_AT_ONCE = 4
/** How close to `AUDIO.exportLufs` the written sound must come (LU), and how many times it is written again to get there. */
const FIT_LU = 0.3
const FIT_TRIES = 3

export interface Loudness {
  /** Integrated loudness (LUFS); -Infinity when there is nothing to measure. */
  lufs: number
  /** True peak (dBTP); -Infinity for silence. */
  peakDb: number
}

function ffmpeg(args: string[], input?: Buffer, signal?: AbortSignal): Promise<string> {
  const { bin, options } = ffmpegTool('ffmpeg')
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const child = spawn(bin, ['-hide_banner', '-nostats', ...args], {
      ...options,
      stdio: [input ? 'pipe' : 'ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr!.on('data', (chunk) => {
      stderr += String(chunk)
    })
    const onAbort = () => child.kill('SIGKILL')
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      reject(err)
    })
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) reject(signal.reason)
      else if (code === 0) resolve(stderr)
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-2000).replace(/\s+/g, ' ').trim()}`))
    })
    if (input) {
      // When ffmpeg stops early its exit code says why; the broken pipe adds nothing.
      child.stdin!.on('error', () => undefined)
      child.stdin!.end(input)
    }
  })
}

/** The figures of the `ebur128` filter's summary, at the end of ffmpeg's log. */
function summaryOf(log: string): Loudness {
  const at = log.lastIndexOf('Summary:')
  if (at < 0) throw new Error('ffmpeg printed no loudness summary')
  const tail = log.slice(at)
  const figure = (pattern: RegExp) => {
    const value = Number(pattern.exec(tail)?.[1])
    return Number.isFinite(value) ? value : -Infinity
  }
  const lufs = figure(/I:\s+(-?[\d.]+) LUFS/)
  return { lufs: lufs <= SILENT_LUFS ? -Infinity : lufs, peakDb: figure(/Peak:\s+(-?[\d.]+) dBFS/) }
}

/** How loud a sound file plays in the export (a mono file counts in both ears). */
export async function fileLoudness(file: string, signal?: AbortSignal): Promise<Loudness> {
  const log = await ffmpeg(['-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'], undefined, signal)
  const loudness = summaryOf(log)
  const mono = /Stream #0:\d+[^\n]*: Audio: [^\n]*?\d+ Hz, (?:mono|1 channels)/.test(log)
  return mono ? { ...loudness, lufs: loudness.lufs + DUAL_MONO_DB } : loudness
}

/**
 * The gain (dB) that brings each scene's voice to `AUDIO.voiceLufs`, by its
 * project path, for `VideoProps.voiceLevelDb`. A voice that cannot be measured
 * (unreadable, or shorter than the 0.4 s a measurement needs) moves as the
 * work's other voices do; when none can be, the voices play as recorded.
 */
export async function voiceLevels(
  props: VideoProps,
  pathOf: (file: string) => string,
  signal?: AbortSignal,
): Promise<Record<string, number>> {
  const files = [...new Set(playback(props).spans.flatMap((s) => (isVoice(s) && s.clip.file ? [s.clip.file] : [])))]
  const gains: (number | undefined)[] = []
  let next = 0
  const measureNext = async (): Promise<void> => {
    while (next < files.length) {
      const i = next++
      gains[i] = levelOf(await measured(pathOf, files[i]!, signal))
    }
  }
  await Promise.all(Array.from({ length: Math.min(MEASURED_AT_ONCE, files.length) }, measureNext))
  const known = gains.filter((g): g is number => g !== undefined).sort((a, b) => a - b)
  if (known.length === 0) return {}
  const usual = known[Math.floor(known.length / 2)]!
  return Object.fromEntries(files.map((file, i) => [file, gains[i] ?? usual]))
}

async function measured(pathOf: (file: string) => string, file: string, signal?: AbortSignal): Promise<Loudness | undefined> {
  try {
    return await fileLoudness(pathOf(file), signal)
  } catch (err) {
    if (signal?.aborted) throw err
    return undefined
  }
}

function levelOf(loudness: Loudness | undefined): number | undefined {
  if (!loudness || !Number.isFinite(loudness.lufs)) return undefined
  const gain = Math.max(-VOICE_REACH_DB, Math.min(VOICE_REACH_DB, AUDIO.voiceLufs - loudness.lufs))
  return Math.round(gain * 10) / 10
}

/**
 * Writes the mixed sound to `out` (WAV) at `AUDIO.exportLufs`, with no true
 * peak over `AUDIO.exportPeakDb` once encoded. Returns what it measured.
 */
export async function levelMix(
  mixed: MixedAudio,
  out: string,
  signal?: AbortSignal,
): Promise<{ before: Loudness; after: Loudness; gainDb: number }> {
  const pcm = Buffer.from(mixed.samples.buffer, mixed.samples.byteOffset, mixed.samples.byteLength)
  const input = ['-f', 'f32le', '-ar', String(mixed.sampleRate), '-ac', '2', '-i', 'pipe:0']
  const before = summaryOf(await ffmpeg([...input, '-af', 'ebur128=peak=true', '-f', 'null', '-'], pcm, signal))
  const ceiling = 10 ** ((AUDIO.exportPeakDb - ENCODE_MARGIN_DB) / 20)
  const write = async (gainDb: number) => {
    const chain = [
      `volume=${gainDb.toFixed(2)}dB`,
      `aresample=${mixed.sampleRate * OVERSAMPLE}`,
      `alimiter=limit=${ceiling.toFixed(4)}:level=false:latency=true`,
      `aresample=${mixed.sampleRate}`,
      'ebur128=peak=true',
    ]
    return summaryOf(await ffmpeg([...input, '-af', chain.join(','), '-c:a', 'pcm_f32le', '-f', 'wav', '-y', out], pcm, signal))
  }
  let gainDb = Number.isFinite(before.lufs) ? Math.min(MIX_LIFT_DB, AUDIO.exportLufs - before.lufs) : 0
  let after = await write(gainDb)
  // The limiter takes some loudness off with the peaks; give it back (a few times at most).
  for (let tries = 0; tries < FIT_TRIES && Number.isFinite(before.lufs); tries++) {
    const short = AUDIO.exportLufs - after.lufs
    if (Math.abs(short) <= FIT_LU || gainDb + short > MIX_LIFT_DB) break
    gainDb += short
    after = await write(gainDb)
  }
  return { before, after, gainDb }
}
