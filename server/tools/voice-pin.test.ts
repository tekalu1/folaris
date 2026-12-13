import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// One work, one voice: the speech model and the voice are written into the brief at the first narration,
// and every narration after that (a remade scene, the voices an export makes) is read by them, whatever
// the settings name by then. The speech API is a stub here; nothing leaves the machine.
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-voice-pin-'))
process.env.FOLARIS_DATA_DIR = dataDir
process.env.LLM_PROVIDER = 'mock'
process.env.IMAGE_PROVIDER = 'mock'
delete process.env.ANTHROPIC_API_KEY
delete process.env.SONIOX_API_KEY
delete process.env.GEMINI_API_KEY
delete process.env.OPENROUTER_API_KEY
delete process.env.OPENROUTER_TTS_MODEL
delete process.env.OPENROUTER_TTS_VOICE

const { DEFAULT_TTS_MODEL, DEFAULT_TTS_VOICE } = await import('../../shared/settings')
const { createProjectDir, readArtifact, readArtifacts, updateArtifact } = await import('../artifacts/store')
const { audioTargets } = await import('../artifacts/status')
const { hashNarration, voiceFor } = await import('../lib/beats')
const { ffmpegPath, runFfmpeg } = await import('../lib/ffmpeg')
const { encodeWav } = await import('../lib/wav')
const { resetSettingsCatalogue } = await import('../providers/openrouter-models')
const { generateImage, saveScript, setBrief, splitBeats, synthesize, updateBeat } = await import('./index')
const { mockScript } = await import('../local-agent/mock')

const canDecode = !!ffmpegPath()

afterAll(async () => {
  const { whenVoiceTidyIdle } = await import('../artifacts/voice-format')
  await whenVoiceTidyIdle()
  await fs.rm(dataDir, { recursive: true, force: true })
})

/** A real one-second MP3, the way a speech model answers. */
async function mp3Base64(): Promise<string> {
  const rate = 24000
  const samples = new Float32Array(rate)
  for (let i = 0; i < samples.length; i++) samples[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / rate)
  const wav = path.join(dataDir, 'src.wav')
  const mp3 = path.join(dataDir, 'src.mp3')
  await fs.writeFile(wav, encodeWav(samples, rate))
  await runFfmpeg(['-y', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '64k', mp3])
  return (await fs.readFile(mp3)).toString('base64')
}

interface Spoken { model: string; voice?: string; input: string }

/** OpenRouter as far as speech goes: the speech model list and `/audio/speech`. Records what was asked. */
function stubSpeechApi(audio: string): Spoken[] {
  const spoken: Spoken[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const at = String(url)
    if (at.includes('/models?output_modalities=speech')) {
      return Response.json({
        data: [
          { id: DEFAULT_TTS_MODEL, supported_voices: ['sarah', DEFAULT_TTS_VOICE, 'adam'], pricing: { prompt: '0.00004', completion: '0' } },
          { id: 'other/tts', supported_voices: ['nova', 'sarah'], pricing: { prompt: '0.00001', completion: '0' } },
        ],
      })
    }
    if (at.endsWith('/audio/speech')) {
      const body = JSON.parse(String(init?.body)) as Spoken & { timestamp_granularities?: string[] }
      spoken.push({ model: body.model, voice: body.voice, input: body.input })
      const chars = [...body.input]
      const characters = chars.map((text, i) => ({ text, start: i / chars.length, end: (i + 1) / chars.length }))
      return body.timestamp_granularities
        ? Response.json({ audio, media_type: 'audio/mpeg', characters })
        : new Response(new Uint8Array(Buffer.from(audio, 'base64')), { status: 200, headers: { 'content-type': 'audio/mpeg' } })
    }
    return new Response('not found', { status: 404 })
  }))
  return spoken
}

let seq = 0
/** A work with its script split into scenes and every picture made; no narration yet. */
async function work(): Promise<{ projectId: string }> {
  const ctx = { projectId: `p-voice-pin-${++seq}` }
  await createProjectDir(ctx.projectId)
  await setBrief(ctx, { theme: 'Morning walk benefits', targetSec: 30 })
  const brief = await readArtifact(ctx.projectId, 'brief')
  await saveScript(ctx, { sentences: mockScript(brief!.body, []) })
  await splitBeats(ctx)
  await generateImage(ctx, {})
  return ctx
}

async function spokenScenes(projectId: string) {
  return (await readArtifacts(projectId)).beats!.body.beats.filter((b) => b.kind === 'main' && b.narration.trim())
}

/** One model and one voice in every request, and those are the ones written in the brief. */
function oneVoice(spoken: Spoken[], voice: { model?: string; voiceId?: string }) {
  expect(spoken.length).toBeGreaterThan(0)
  expect(new Set(spoken.map((s) => `${s.model} ${s.voice}`))).toEqual(new Set([`${voice.model} ${voice.voiceId}`]))
}

describe.skipIf(!canDecode)('one voice per work', () => {
  let audio = ''
  beforeEach(async () => {
    audio ||= await mp3Base64()
    resetSettingsCatalogue()
    vi.stubEnv('TTS_PROVIDER', 'openrouter')
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('reads a remade scene and an export\'s voices with the model and voice of the first narration, even after the settings change', async () => {
    const spoken = stubSpeechApi(audio)
    const ctx = await work()
    const scenes = await spokenScenes(ctx.projectId)

    expect(Number((await synthesize(ctx, {})).done)).toBe(scenes.length)
    const pinned = (await readArtifact(ctx.projectId, 'brief'))!.body.voice
    expect(pinned).toMatchObject({ model: DEFAULT_TTS_MODEL, voiceId: DEFAULT_TTS_VOICE })
    oneVoice(spoken, pinned)

    // The settings now name another speech model, one that also offers a voice the work could fall to.
    vi.stubEnv('OPENROUTER_TTS_MODEL', 'other/tts')
    resetSettingsCatalogue()

    // A scene's line is edited and remade from the scene.
    await updateBeat(ctx, { beatId: scenes[0].id, narration: 'A new first line for the walk.' })
    expect(Number((await synthesize(ctx, {})).done)).toBe(1)

    // Another is edited, and the export makes the voices that are out of date (render's `ensureUpstream`).
    await updateBeat(ctx, { beatId: scenes[1].id, narration: 'A second line, said again.' })
    const stale = audioTargets(await readArtifacts(ctx.projectId)).map((b) => b.id)
    expect(stale).toEqual([scenes[1].id])
    expect(Number((await synthesize(ctx, { beatIds: stale })).done)).toBe(1)

    expect((await readArtifact(ctx.projectId, 'brief'))!.body.voice).toEqual(pinned)
    oneVoice(spoken, pinned)
    expect(spoken).toHaveLength(scenes.length + 2)
    expect(audioTargets(await readArtifacts(ctx.projectId))).toEqual([])
  }, 60_000)

  it('remakes every scene of a work made before voices were written down, so an edit does not leave two voices', async () => {
    const spoken = stubSpeechApi(audio)
    const ctx = await work()
    const scenes = await spokenScenes(ctx.projectId)
    expect(Number((await synthesize(ctx, {})).done)).toBe(scenes.length)

    // Make it the way an older version left it: a voice with neither a model nor a voice id, and the
    // narrations hashed for that voice. Nothing is out of date.
    const old = { provider: 'openrouter' as const, speed: 1.3 }
    await updateArtifact(ctx.projectId, 'brief', { tool: 'test' }, (current) => ({ ...current!, voice: old }), { keepInputs: true })
    await updateArtifact(ctx.projectId, 'audio', { tool: 'test' }, (current) => {
      const items = { ...current!.items }
      for (const scene of scenes) items[scene.id] = { ...items[scene.id], hash: hashNarration(scene.narration, voiceFor(old, scene)) }
      return { ...current!, items }
    }, { keepInputs: true })
    expect(audioTargets(await readArtifacts(ctx.projectId))).toEqual([])
    spoken.length = 0

    // One scene is edited and remade on its own.
    await updateBeat(ctx, { beatId: scenes[2].id, narration: 'The third line, now shorter.' })
    expect(Number((await synthesize(ctx, { beatIds: [scenes[2].id] })).done)).toBe(scenes.length)

    const pinned = (await readArtifact(ctx.projectId, 'brief'))!.body.voice
    expect(pinned).toEqual({ ...old, model: DEFAULT_TTS_MODEL, voiceId: DEFAULT_TTS_VOICE })
    oneVoice(spoken, pinned)
    expect(new Set(spoken.map((s) => s.input)).size).toBe(scenes.length)
    expect(audioTargets(await readArtifacts(ctx.projectId))).toEqual([])
  }, 60_000)
})
