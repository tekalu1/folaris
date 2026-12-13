import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { VOICE_SPEED } from '../../shared/style'
import { hashNarration } from '../lib/beats'
import { ensureDir } from '../lib/ensure-dir'
import { projectFile } from '../lib/paths'
import { getTts } from '../providers/index'
import { assertVoiceKnown, synthesize } from '../tools/index'
import { briefOf } from './common'
import { defineOp } from './registry'

const VOICE_SAMPLE_TEXT = 'Hello. This is the voice for your video.'

/**
 * Reads the sample in one voice at one speed (`audio/sample-<hash>.<ext>`), paid
 * for like a scene's voice. The same voice and speed are read once: the file is
 * kept, and asking again answers with it.
 */
async function sampleVoice(projectId: string, voiceId: string, speed: number | undefined) {
  const brief = await briefOf(projectId)
  await assertVoiceKnown(voiceId)
  // Heard in the model the settings name now, which offered this id: choosing it clears the work's model
  // (`setBrief`), and the next narration writes down this one.
  const { model: _pinned, ...current } = brief.voice
  const voice = { ...current, voiceId, speed: speed ?? brief.voice.speed }
  const tts = getTts()
  const file = `audio/sample-${hashNarration(VOICE_SAMPLE_TEXT, voice)}.${tts.ext}`
  const abs = projectFile(projectId, file)
  if (
    await fs
      .stat(abs)
      .then(() => true)
      .catch(() => false)
  ) {
    return { file }
  }
  await ensureDir(path.dirname(abs))
  let made: Awaited<ReturnType<typeof tts.synthesize>>
  try {
    made = await tts.synthesize(VOICE_SAMPLE_TEXT, voice, abs)
  } catch (err) {
    throw err
  }
  return { file, durationSec: made.durationSec }
}

export const audioOps = [
  defineOp({
    id: 'audio.synthesize',
    tool: 'synthesize',
    scope: 'project',
    ai: 'direct',
    summary: 'Generate scene narration',
    title: 'Narrate',
    description:
      'Omit beatIds or pass an empty array for all missing or outdated narration. Supply IDs only for specific scenes.',
    input: z.object({ beatIds: z.array(z.string()).optional() }),
    example: {},
    run: (ctx, args) => synthesize(ctx, args),
  }),

  defineOp({
    id: 'audio.sample',
    http: { method: 'POST', path: '/projects/:id/voices/sample' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Preview voice and speed using a cached sample.',
    description:
      'The preview returns a playable project file. Use brief.set to change voiceId or speed.',
    input: z.object({
      voiceId: z.string().min(1).describe('ID from voices.list'),
      speed: z.number().min(VOICE_SPEED.min).max(VOICE_SPEED.max).optional().describe('Speech rate. Defaults to project rate.'),
    }),
    example: { voiceId: 'mock-a', speed: 1.3 },
    run: (ctx, args) => sampleVoice(ctx.projectId, args.voiceId, args.speed),
  }),
]
