import crypto from 'node:crypto'
import { keepCopies, mainClipOf } from '../../shared/scene-edit'
import { composeTimeline, composeBeats } from '../artifacts/compose'
import { conflict } from './scene-edit'
import path from 'node:path'
import type { AudioBody, BeatSpec, VoiceSetting } from '../../shared/types'
import { withRunning } from '../artifacts/running'
import { audioTargets } from '../artifacts/status'
import { readArtifacts, updateArtifact, updateSceneParts } from '../artifacts/store'
import { hashNarration, voiceFor } from '../lib/beats'
import { notFound, stopIfCancelled } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { mapLimit } from '../lib/pool'
import { checkActivity } from '../lib/activity'
import { getAsr, getTts } from '../providers/index'
import { type ToolResult, requireBrief } from './brief'
import { type ToolCtx, type ToolProgress, runTool } from './context'
import { ensureDir } from '../lib/ensure-dir'

function intEnv(name: string, fallback: number): number {
  const raw = Number(process.env[name])
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : fallback
}

const ttsConcurrency = (): number => intEnv('AUTO_TTS_CONCURRENCY', 3)

/**
 * One voice, saved on its own the moment it lands — same reason as the
 * pictures: a run that dies halfway must not have to be paid for twice.
 */
async function record(
  projectId: string,
  beatId: string,
  audio: AudioBody['items'][string],
  chatId?: string,
): Promise<number> {
  const by = { tool: 'synthesize', model: getTts().name, chatId }
  const versions = await updateSceneParts(projectId, artifacts => {
    const spec = artifacts.beats?.body.beats.find(b => b.id === beatId)
    const voice = artifacts.brief?.body.voice
    const { timeline } = composeTimeline(artifacts)
    if (!spec || !voice || !mainClipOf(timeline, beatId, 'voice') ||
        audio.hash !== hashNarration(spec.narration, voiceFor(voice, spec))) conflict()
    const current = artifacts.assets
    keepCopies(timeline, composeBeats(artifacts).find(b => b.id === beatId)!, 'voice')
    const body: AudioBody = { items: { ...artifacts.audio?.body.items, [beatId]: audio } }
    return [
      { kind: 'assets', producedBy: by, body: { ...current?.body, items: current?.body.items ?? {}, timeline }, rawInputs: current?.inputs },
      { kind: 'audio', producedBy: by, body },
    ]
  })
  return versions.audio!
}

/**
 * Writes the speech model and the voice into the brief before the work's first narration, and returns the
 * voice to read with (the same object when nothing was written).
 *
 * Without it each narration asked whatever the settings named at that moment, so a scene remade after an
 * edit, or a voice an export made, could be read by another model or another voice than the scenes around
 * it. Once written, `synthesizeSpeech` asks the work's model and voice whatever the settings say later.
 */
export async function pinVoice(projectId: string, voice: VoiceSetting, text: string, chatId?: string): Promise<VoiceSetting> {
  const tts = getTts()
  if (!tts.pin || (voice.model && voice.voiceId)) return voice
  const pinned = await tts.pin(voice, text)
  if (!pinned || (pinned.model === voice.model && pinned.voiceId === voice.voiceId)) return voice
  const saved = await updateArtifact(projectId, 'brief', { tool: 'synthesize', model: pinned.model, chatId }, (current) => {
    if (!current) throw notFound('This video')
    // A voice chosen in the meantime stands; it is written down on its own first narration.
    if (current.voice.model !== voice.model || current.voice.voiceId !== voice.voiceId) return current
    const { voiceId: _old, ...rest } = current.voice
    return { ...current, voice: { ...rest, model: pinned.model, ...(pinned.voiceId ? { voiceId: pinned.voiceId } : {}) } }
  }, { keepInputs: true })
  return saved.body.voice
}

export interface SynthesizeInput {
  beatIds?: string[]
}

function nothingToSay(beats: BeatSpec[], input: SynthesizeInput): string {
  if (input.beatIds && input.beatIds.length > 0) return 'Scene not found'
  const voices = beats.filter((b) => b.kind === 'main' && b.narration.trim()).length
  if (voices === 0) return 'No scenes contain narration'
  return `${voices} scenes already have audio`
}

export async function synthesize(ctx: ToolCtx, input: SynthesizeInput): Promise<ToolResult> {
  return runTool(ctx, 'synthesize', input, 'Creating narration…', async (progress) => {
    const brief = await requireBrief(ctx.projectId)
    const artifacts = await readArtifacts(ctx.projectId)
    const beats = artifacts.beats?.body.beats ?? []
    if (beats.length === 0) throw notFound('This scene')
    const audio = artifacts.audio

    let targets = audioTargets(artifacts, input)
    if (targets.length === 0) {
      const label = nothingToSay(beats, input)
      return {
        result: { ok: true, kind: 'audio', version: audio?.version ?? 0, summary: label },
        label,
      }
    }

    const voice = await pinVoice(ctx.projectId, brief.voice, targets.map((b) => b.narration).join(' '), ctx.chatId)
    if (voice !== brief.voice) {
      // The voice was written down just now. The scenes made before it were read by whatever the settings
      // said at the time, so they are stale under the pinned voice and are made again with the rest: the
      // work ends in one voice, not the edited scenes in a new one and the others in the old.
      const after = await readArtifacts(ctx.projectId)
      const ids = new Set([...targets, ...audioTargets(after)].map((b) => b.id))
      targets = audioTargets(after, { all: true }).filter((b) => ids.has(b.id))
    }

    // An account that has used up its month hears so once, here, rather than
    // from the first scene.
    const version = await withRunning(ctx.projectId, ['audio'], () =>
      runVoices(ctx, targets, voice, progress),
    )
    return {
      result: {
        ok: true,
        kind: 'audio',
        version,
        summary: `${targets.length} items`,
        done: targets.length,
      } as ToolResult,
      label: 'Narration is ready',
      detail: `${targets.length} items`,
      refs: [{ kind: 'audio' as const, version }],
      logged: { kind: 'audio' as const, to: version, summary: `${targets.length} items` },
    }
  })
}

async function runVoices(
  ctx: ToolCtx,
  targets: BeatSpec[],
  voice: VoiceSetting,
  progress: ToolProgress,
): Promise<number> {
  const tts = getTts()
  const asr = getAsr()
  let done = 0
  let version = 0
  progress.count(0, targets.length)

  await mapLimit(targets, ttsConcurrency(), async (beat) => {
    stopIfCancelled(ctx.signal)
    const sayer = voiceFor(voice, beat)
    const hash = hashNarration(beat.narration, sayer)
    const rel = `audio/${beat.id}-${hash}-${crypto.randomBytes(3).toString('hex')}.${tts.ext}`
    const abs = projectFile(ctx.projectId, rel)
    await ensureDir(path.dirname(abs))
    // Held one scene at a time, like the pictures: the voice is paid for by the
    // amount read, and a call can hold any number of scenes. Past the month's
    // ceiling this throws, which stops the queue; the voices made so far stay.
    let made: Awaited<ReturnType<typeof tts.synthesize>>
    try {
      made = await tts.synthesize(beat.narration, sayer, abs)
    } catch (err) {
      throw err
    }
    const { costUsd, ...audio } = made
    checkActivity()

    let words = audio.words
    if ((!words || words.length === 0) && asr) {
      try {
        words = await asr.words(abs, beat.narration)
      } catch {
        words = undefined // timings are a nicety, never a reason to fail
      }
    }

    checkActivity()
    version = await record(ctx.projectId, beat.id, { ...audio, file: rel, words, hash, said: beat.narration.trim() }, ctx.chatId)
    done += 1
    progress.count(done, targets.length)
    progress.label('Creating narration')
    progress.detail(`${done}/${targets.length}`)
  })

  return version
}
