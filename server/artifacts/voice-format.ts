import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import type { ArtifactSet } from '../../shared/types'
import { runFfmpeg } from '../lib/ffmpeg'
import { projectFile } from '../lib/paths'
import { hashBody, refreshInput, updateArtifact } from './store'


/**
 * A hash the tidy-up is about to record on an artifact's input: the render
 * recorded `from`, the artifact now hashes `to`, and `refreshInput` will
 * connect the two. Until it does, the status must not call the render stale
 * because of this one change.
 */
interface VoiceTidySwap {
  from: string
  to: string
}

export type VoiceTidy = Partial<Record<'audio' | 'assets', VoiceTidySwap>>

/** The swaps in flight, so the status can hide the moment between them. */
const tidyingInputs = new Map<string, VoiceTidy>()

/** What a tidy-up in flight is about to record on the render, if anything. */
export function voiceTidyOf(projectId: string): VoiceTidy | undefined {
  return tidyingInputs.get(projectId)
}

const tidying = new Map<string, Promise<boolean>>()

/**
 * Waits until no tidy-up is writing any more. Tests that delete their data
 * directory use it, so the cleanup never unlinks a WAV that ffmpeg still has
 * open. Opening a work never waits on it.
 */
export async function whenVoiceTidyIdle(projectId?: string): Promise<void> {
  for (;;) {
    const pending = (projectId ? [tidying.get(projectId)] : [...tidying.values()]).filter(
      (p): p is Promise<boolean> => !!p,
    )
    if (pending.length === 0) return
    await Promise.allSettled(pending)
  }
}

const WAV = /\.wav$/i

async function isFile(file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).size > 0
  } catch {
    return false
  }
}

async function toMp3(from: string, to: string): Promise<void> {
  if (await isFile(to)) return
  const temp = `${to}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.part.mp3`
  try {
    await runFfmpeg([
      '-y', '-i', from,
      '-ar', '48000', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '96k',
      temp,
    ])
    await fs.rename(temp, to)
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {})
  }
}

/** Converts one `.wav` reference; returns the MP3 path, or undefined when it was left alone. */
async function compressed(projectId: string, file: string): Promise<string | undefined> {
  if (!WAV.test(file)) return undefined
  const from = projectFile(projectId, file)
  if (!(await isFile(from))) return undefined
  const to = file.replace(WAV, '.mp3')
  try {
    await toMp3(from, projectFile(projectId, to))
    return to
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[voice-format] could not compress ${file}: ${String(err)}`)
    return undefined
  }
}

/**
 * Compresses the WAV voices a work still points at, in the audio artifact and
 * in the voice clips of its tracks, and moves the references to the MP3. Every
 * other field of a voice (hash, words, said, durationSec, provider) is kept.
 * Returns true when an artifact was written.
 *
 * Never throws: a work must open even when one voice cannot be converted.
 */
export function compactVoices(projectId: string, artifacts: ArtifactSet): Promise<boolean> {
  if (tidying.has(projectId)) return Promise.resolve(false)
  const task = tidyVoices(projectId, artifacts).catch((err) => {
    // eslint-disable-next-line no-console
    console.warn(`[voice-format] could not finish the WAV tidy-up in ${projectId}: ${String(err)}`)
    return false
  })
  tidying.set(projectId, task)
  void task.finally(() => {
    if (tidying.get(projectId) === task) tidying.delete(projectId)
  })
  return task
}

async function tidyVoices(projectId: string, artifacts: ArtifactSet): Promise<boolean> {
  const voices = Object.entries(artifacts.audio?.body.items ?? {}).filter(([, item]) => WAV.test(item.file))
  const clips = (artifacts.assets?.body.tracks ?? []).flatMap((track) =>
    (track.clips ?? []).flatMap((clip) =>
      clip.file && WAV.test(clip.file) ? [{ trackId: track.id, clipId: clip.id, file: clip.file }] : [],
    ),
  )
  if (voices.length === 0 && clips.length === 0) return false

  let written = false
  try {
    const audioSwaps = new Map<string, { from: string; to: string }>()
    for (const [beatId, item] of voices) {
      const to = await compressed(projectId, item.file)
      if (to) audioSwaps.set(beatId, { from: item.file, to })
    }
    if (audioSwaps.size > 0) {
      let before: string | undefined
      const saved = await updateArtifact(
        projectId,
        'audio',
        { tool: 'audio_compact' },
        (current) => {
          before = current ? hashBody(current) : undefined
          const items = { ...(current?.items ?? {}) }
          for (const [beatId, swap] of audioSwaps) {
            const item = items[beatId]
            if (item && item.file === swap.from) items[beatId] = { ...item, file: swap.to }
          }
          return { items }
        },
        { keepInputs: true },
      )
      if (before && before !== saved.hash) {
        const pending: VoiceTidy = { ...(tidyingInputs.get(projectId) ?? {}), audio: { from: before, to: saved.hash } }
        tidyingInputs.set(projectId, pending)
        try {
          await refreshInput(projectId, 'render', 'audio', before, saved.hash)
        } finally {
          if (tidyingInputs.get(projectId) === pending) tidyingInputs.delete(projectId)
        }
      }
      written = true
    }

    const clipSwaps = new Map<string, { from: string; to: string }>()
    for (const clip of clips) {
      const to = await compressed(projectId, clip.file)
      if (to) clipSwaps.set(`${clip.trackId}/${clip.clipId}`, { from: clip.file, to })
    }
    if (clipSwaps.size > 0) {
      let before: string | undefined
      const saved = await updateArtifact(
        projectId,
        'assets',
        { tool: 'audio_compact' },
        (current) => {
          before = current ? hashBody(current) : undefined
          if (!current?.tracks) return current ?? { items: {} }
          return {
            ...current,
            tracks: current.tracks.map((track) => ({
              ...track,
              ...(track.clips
                ? {
                    clips: track.clips.map((clip) => {
                      const swap = clipSwaps.get(`${track.id}/${clip.id}`)
                      return swap && clip.file === swap.from ? { ...clip, file: swap.to } : clip
                    }),
                  }
                : {}),
            })),
          }
        },
        { keepInputs: true },
      )
      if (before && before !== saved.hash) {
        const pending: VoiceTidy = { ...(tidyingInputs.get(projectId) ?? {}), assets: { from: before, to: saved.hash } }
        tidyingInputs.set(projectId, pending)
        try {
          await refreshInput(projectId, 'render', 'assets', before, saved.hash)
        } finally {
          if (tidyingInputs.get(projectId) === pending) tidyingInputs.delete(projectId)
        }
      }
      written = true
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[voice-format] left the remaining WAV voices alone in ${projectId}: ${String(err)}`)
  }
  return written
}
