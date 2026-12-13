import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { ArtifactSet, StageKind } from '../../shared/types'
import { ffmpegPath, probeDurationSec } from '../lib/ffmpeg'
import { encodeWav } from '../lib/wav'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-voice-format-'))
process.env.FOLARIS_DATA_DIR = dataDir

const { createProjectDir, listHistory, readArtifact, readArtifacts, readHistory, saveArtifact } = await import('./store')
const { compactVoices } = await import('./voice-format')
const { projectFile } = await import('../lib/paths')
const { projectView } = await import('./index')
const { stageStatus } = await import('./status')
const { hashNarration } = await import('../lib/beats')

afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true })
})

const canDecode = !!ffmpegPath()

/** A real one-second 48 kHz mono WAV, the shape every stored voice had. */
async function tone(file: string, seconds = 1): Promise<void> {
  const rate = 48000
  const samples = new Float32Array(rate * seconds)
  for (let i = 0; i < samples.length; i++) samples[i] = 0.1 * Math.sin((2 * Math.PI * 220 * i) / rate)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, encodeWav(samples, rate))
}

async function size(file: string): Promise<number> {
  return (await fs.stat(file)).size
}

describe.skipIf(!canDecode)('compactVoices', () => {
  it('converts a scene voice once, keeps every other field and the old WAV, and does nothing the next time', async () => {
    const id = 'p1'
    await createProjectDir(id)
    await tone(projectFile(id, 'audio/b1-abc.wav'))
    const saved = await saveArtifact(id, {
      kind: 'audio',
      producedBy: { tool: 'test' },
      body: {
        items: {
          b1: {
            file: 'audio/b1-abc.wav',
            durationSec: 1,
            provider: 'mock',
            hash: 'h1',
            words: [{ text: 'a', start: 0, end: 1 }],
            said: 'a',
          },
        },
      },
    })

    expect(await compactVoices(id, { audio: saved })).toBe(true)
    const after = (await readArtifact(id, 'audio'))!
    expect(after.version).toBe(saved.version + 1)
    expect(after.producedBy.tool).toBe('audio_compact')
    expect(after.body.items.b1).toEqual({ ...saved.body.items.b1, file: 'audio/b1-abc.mp3' })
    // The old WAV stays: the undo points back at it, and a render may be reading it right now.
    expect(await size(projectFile(id, 'audio/b1-abc.wav'))).toBeGreaterThan(0)
    expect(await size(projectFile(id, 'audio/b1-abc.mp3'))).toBeLessThan(
      await size(projectFile(id, 'audio/b1-abc.wav')),
    )
    const seconds = await probeDurationSec(projectFile(id, 'audio/b1-abc.mp3'))
    expect(seconds).toBeGreaterThan(0.9)
    expect(seconds).toBeLessThan(1.2)

    // Opening the work again finds nothing left to do.
    expect(await compactVoices(id, { audio: after })).toBe(false)
    expect((await readArtifact(id, 'audio'))!.version).toBe(after.version)
  })

  it('leaves a reference alone when its file is gone', async () => {
    const id = 'p2'
    await createProjectDir(id)
    const saved = await saveArtifact(id, {
      kind: 'audio',
      producedBy: { tool: 'test' },
      body: { items: { b1: { file: 'audio/missing.wav', durationSec: 1, provider: 'mock', hash: 'h' } } },
    })
    expect(await compactVoices(id, { audio: saved })).toBe(false)
    expect((await readArtifact(id, 'audio'))!.version).toBe(saved.version)
  })

  it('converts a voice clip on a track too, and keeps the clip', async () => {
    const id = 'p3'
    await createProjectDir(id)
    await tone(projectFile(id, 'audio/track-t1-c1-x.wav'))
    const saved = await saveArtifact(id, {
      kind: 'assets',
      producedBy: { tool: 'test' },
      body: {
        items: {},
        tracks: [
          {
            id: 't1',
            kind: 'voice',
            clips: [
              { id: 'c1', fromSec: 0, toSec: 1, x: 0, y: 0, w: 1, opacity: 1, file: 'audio/track-t1-c1-x.wav', text: 'a' },
            ],
          },
        ],
      },
    })
    expect(await compactVoices(id, { assets: saved })).toBe(true)
    const after = (await readArtifact(id, 'assets'))!
    expect(after.body.tracks?.[0].clips?.[0].file).toBe('audio/track-t1-c1-x.mp3')
    expect(after.body.tracks?.[0].clips?.[0].text).toBe('a')
    expect(await size(projectFile(id, 'audio/track-t1-c1-x.wav'))).toBeGreaterThan(0)
  })
})

const voice = { provider: 'mock' as const, speed: 1 }

async function until(check: () => Promise<boolean>, ms = 20000): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('timed out')
}

function stageOf(artifacts: ArtifactSet, kind: StageKind): string {
  return stageStatus({ artifacts }).stages.find((s) => s.kind === kind)!.state
}

describe.skipIf(!canDecode)('the voice tidy-up', () => {
  it('hands the work back with its WAV references and compresses in the background', async () => {
    const id = 'p4'
    await createProjectDir(id)
    await saveArtifact(id, {
      kind: 'brief',
      producedBy: { tool: 'test' },
      body: { theme: 'Morning', targetSec: 1, voice, title: 'Morning' },
    })
    await tone(projectFile(id, 'audio/b1-bg.wav'))
    await saveArtifact(id, {
      kind: 'audio',
      producedBy: { tool: 'test' },
      body: { items: { b1: { file: 'audio/b1-bg.wav', durationSec: 1, provider: 'mock', hash: 'h', said: 'a' } } },
    })

    const view = await projectView(id)
    expect(view.artifacts.audio?.body.items.b1.file).toBe('audio/b1-bg.wav')
    await until(async () => (await readArtifact(id, 'audio'))?.body.items.b1.file === 'audio/b1-bg.mp3')
  })

  it('keeps the render fresh and the WAV version in history', async () => {
    const id = 'p5'
    await createProjectDir(id)
    await tone(projectFile(id, 'audio/b1-render.wav'))
    await tone(projectFile(id, 'audio/clip-c1.wav'))
    const narration = 'Morning walk.'
    await saveArtifact(id, {
      kind: 'brief',
      producedBy: { tool: 'test' },
      body: { theme: 'Morning', targetSec: 1, voice, title: 'Morning' },
    })
    await saveArtifact(id, {
      kind: 'beats',
      producedBy: { tool: 'test' },
      body: {
        beats: [
          {
            id: 'b1',
            kind: 'main',
            narration,
            caption: [{ text: 'Morning', color: 'white' }],
            asset: { query: 'Morning road' },
            factIds: [],
            transitionOut: { type: 'punch_zoom', frames: 6 },
          },
        ],
      },
    })
    await saveArtifact(id, {
      kind: 'assets',
      producedBy: { tool: 'test' },
      body: {
        items: { b1: { file: 'assets/b1.png', source: 'generated', status: 'ready', queryUsed: 'Morning road' } },
        tracks: [
          {
            id: 't1',
            kind: 'voice',
            clips: [
              { id: 'c1', fromSec: 0, toSec: 1, x: 0, y: 0, w: 1, opacity: 1, file: 'audio/clip-c1.wav', text: 'a' },
            ],
          },
        ],
      },
    })
    const audio = await saveArtifact(id, {
      kind: 'audio',
      producedBy: { tool: 'test' },
      body: {
        items: {
          b1: { file: 'audio/b1-render.wav', durationSec: 1, provider: 'mock', hash: hashNarration(narration, voice), said: narration },
        },
      },
    })
    await saveArtifact(id, {
      kind: 'render',
      producedBy: { tool: 'test' },
      body: { file: 'out/video.mp4', durationSec: 1, renderedAt: '2026-01-01T00:00:00.000Z' },
    })

    const before = await readArtifacts(id)
    expect(before.render?.inputs.audio).toBe(before.audio?.hash)
    expect(before.render?.inputs.assets).toBe(before.assets?.hash)
    expect(stageOf(before, 'render')).toBe('done')

    await compactVoices(id, before)

    const after = await readArtifacts(id)
    expect(after.audio?.hash).not.toBe(audio.hash)
    expect(after.assets?.hash).not.toBe(before.assets?.hash)
    expect(after.render?.inputs.audio).toBe(after.audio?.hash)
    expect(after.render?.inputs.assets).toBe(after.assets?.hash)
    expect(stageOf(after, 'render')).toBe('done')
    expect(await listHistory(id, 'audio')).toContain(audio.version)
    expect((await readHistory(id, 'audio', audio.version))?.body.items.b1.file).toBe('audio/b1-render.wav')
  })

  it('never points at a half-written MP3 left by a stopped process', async () => {
    const id = 'p6'
    await createProjectDir(id)
    await tone(projectFile(id, 'audio/b1-crash.wav'))
    await fs.writeFile(projectFile(id, 'audio/b1-crash.mp3.9999-deadbeef.part.mp3'), 'half an mp3')
    const saved = await saveArtifact(id, {
      kind: 'audio',
      producedBy: { tool: 'test' },
      body: { items: { b1: { file: 'audio/b1-crash.wav', durationSec: 1, provider: 'mock', hash: 'h' } } },
    })

    expect(await compactVoices(id, { audio: saved })).toBe(true)
    expect((await readArtifact(id, 'audio'))?.body.items.b1.file).toBe('audio/b1-crash.mp3')
    const seconds = await probeDurationSec(projectFile(id, 'audio/b1-crash.mp3'))
    expect(seconds).toBeGreaterThan(0.9)
    expect(seconds).toBeLessThan(1.2)
  })

  it('runs one tidy-up per work when two opens overlap', async () => {
    const id = 'p7'
    await createProjectDir(id)
    await tone(projectFile(id, 'audio/b1-once.wav'))
    const saved = await saveArtifact(id, {
      kind: 'audio',
      producedBy: { tool: 'test' },
      body: { items: { b1: { file: 'audio/b1-once.wav', durationSec: 1, provider: 'mock', hash: 'h' } } },
    })

    const [first, second] = await Promise.all([
      compactVoices(id, { audio: saved }),
      compactVoices(id, { audio: saved }),
    ])
    expect([first, second].filter(Boolean)).toHaveLength(1)
    expect((await readArtifact(id, 'audio'))?.version).toBe(saved.version + 1)
  })
})
