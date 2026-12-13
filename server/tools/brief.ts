import { BRIEF_ASKS, type BriefBody, type BriefMusic, type BriefStyle, type Format, type VoiceSetting, type WorkKind } from '../../shared/types'
import { cleanBriefStyle } from '../../shared/brief-style'
import { SCRIPT, VOICE_SPEED, mergeMusic, voiceGainDb, voiceSpeed } from '../../shared/style'
import { readArtifact, updateArtifact } from '../artifacts/store'
import { resolveAttachments } from '../attachments/store'
import { AppError, notFound } from '../lib/errors'
import { getTts } from '../providers/index'
import { type ToolCtx, runTool } from './context'
import { proposal } from './refs-auto'

/** What every tool answers with: short, and never the artifact's body. */
export interface ToolResult {
  ok: true
  kind: string
  version: number
  summary: string
  [extra: string]: unknown
}

export interface SetBriefInput {
  speed?: number
  audience?: string
  angle?: string
  tone?: string
  look?: string
  theme?: string
  targetSec?: number
  voiceId?: string
  gainDb?: number
  title?: string
  attachments?: string[]
  music?: BriefMusic
  kind?: WorkKind
  style?: BriefStyle
  format?: Format
}

/**
 * The voices this provider actually has, cached for a minute.
 *
 * It exists to answer one question — is this id real? — because an agent will
 * cheerfully pass `voiceId: "default"` into `set_brief` while doing something
 * else entirely, and nothing downstream notices until the voice stage fails,
 * several minutes and one render later. A listing that cannot be fetched
 * returns null and the id is accepted: a network hiccup must not block an edit.
 */
const VOICE_CACHE_MS = 60_000
let voiceCache: { at: number; provider: string; ids: Set<string> } | null = null

async function knownVoiceIds(): Promise<Set<string> | null> {
  const tts = getTts()
  if (voiceCache && voiceCache.provider === tts.name && Date.now() - voiceCache.at < VOICE_CACHE_MS) {
    return voiceCache.ids
  }
  try {
    const ids = new Set((await tts.voices()).map((voice) => voice.id))
    if (ids.size === 0) return null
    voiceCache = { at: Date.now(), provider: tts.name, ids }
    return ids
  } catch {
    return null
  }
}

/** The voice a project ships with when the caller named none. */
async function defaultVoice(): Promise<VoiceSetting> {
  const tts = getTts()
  let voiceId: string | undefined
  try {
    voiceId = (await tts.voices())[0]?.id
  } catch {
    voiceId = undefined
  }
  return { provider: tts.name, voiceId, speed: VOICE_SPEED.defaultForNew }
}

const UNTITLED = 'Untitled video'

function styleAfter(
  current: BriefStyle | undefined,
  input: BriefStyle | undefined,
  oldTheme: string | undefined,
  theme: string,
  exists: boolean,
): BriefStyle | undefined {
  if (input) return cleanBriefStyle(input)
  if (!exists) return { pick: 'auto' }
  if (current?.pick === 'auto' && current.chosen && theme !== (oldTheme ?? '')) return { pick: 'auto' }
  return current
}

function titleFromTheme(theme: string): string {
  const line = theme
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .find((l) => l.length > 0)
  if (!line) return UNTITLED
  return line.length > 24 ? `${line.slice(0, 24)}…` : line
}

/** Refuses a voice this provider does not have. Asked before anything is written. */
export async function assertVoiceKnown(voiceId: string | undefined): Promise<void> {
  if (!voiceId) return
  const known = await knownVoiceIds()
  if (known && !known.has(voiceId)) {
    throw new AppError(
      'unknown_voice',
      'Choose an available voice from the list.',
    )
  }
}

export async function setBrief(
  ctx: ToolCtx,
  input: SetBriefInput,
  options: { tool?: string; allowEmptyTheme?: boolean; autoRefs?: boolean } = {},
): Promise<ToolResult> {
  const tool = options.tool ?? 'set_brief'
  return runTool(ctx, tool, input, 'Updating brief…', async () => {
    const current = await readArtifact(ctx.projectId, 'brief')
    if (!current && !input.theme?.trim() && !options.allowEmptyTheme) {
      throw new AppError('empty_theme', 'Enter a topic.')
    }

    await assertVoiceKnown(input.voiceId)
    const voice: VoiceSetting = input.voiceId
      ? { ...(current?.body.voice ?? (await defaultVoice())), voiceId: input.voiceId }
      : { ...(current?.body.voice ?? (await defaultVoice())) }
    // Another voice is one from the list of the model the settings name now: the model the work was read
    // in goes with the old voice, and the next narration writes down the current one (`pinVoice`).
    if (input.voiceId && input.voiceId !== current?.body.voice.voiceId) delete voice.model

    if (input.speed !== undefined) voice.speed = voiceSpeed(input.speed)
    if (input.gainDb !== undefined) {
      const gain = voiceGainDb(input.gainDb)
      if (gain === 0) delete voice.gainDb
      else voice.gainDb = gain
    }
    const theme = input.theme?.trim() ?? current?.body.theme ?? ''
    const attachments = input.attachments ? await resolveAttachments(ctx.projectId, input.attachments) : current?.body.attachments
    const kind = current ? current.body.kind : input.kind
    const style = kind === 'studio' ? undefined : styleAfter(current?.body.style, input.style, current?.body.theme, theme, current !== undefined)
    const format = current ? current.body.format : input.format
    const music = mergeMusic(current?.body.music, input.music)
    const body: BriefBody = {
      ...(kind ? { kind } : {}),
      ...(format ? { format } : {}),
      ...(music ? { music } : {}),
      ...(style ? { style } : {}),
      theme,
      ...(attachments?.length ? { attachments } : {}),
      audience: input.audience?.trim() ?? current?.body.audience ?? '',
      angle: input.angle?.trim() ?? current?.body.angle ?? '',
      tone: input.tone?.trim() ?? current?.body.tone ?? '',
      look: input.look?.trim() ?? current?.body.look ?? '',
      targetSec:
        typeof input.targetSec === 'number' && input.targetSec > 0
          ? Math.round(input.targetSec)
          : (current?.body.targetSec ?? SCRIPT.defaultTargetSec),
      voice,
      title: input.title?.trim() || (current?.body.title && current.body.title !== UNTITLED ? current.body.title : titleFromTheme(theme)),
    }

    const envelope = await updateArtifact(ctx.projectId, 'brief', { tool }, (latest) => ({
      ...body,
      ...(latest?.references?.length ? { references: latest.references } : {}),
      referencePlan: options.autoRefs && theme && (latest?.theme !== theme || (input.theme !== undefined && !latest.referencePlan))
        ? proposal(theme, latest?.references) : latest?.referencePlan,
      ...(latest?.droppedRefs?.length ? { droppedRefs: latest.droppedRefs } : {}),
      ...(latest?.refsFind ? { refsFind: latest.refsFind } : {}),
    }))
    const summary = `${body.targetSec} seconds`
    return {
      result: { ok: true, kind: 'brief', version: envelope.version, summary, referencePlan: envelope.body.referencePlan } as ToolResult,
      label: current ? 'Brief updated' : 'Brief created',
      detail: current ? undefined : summary,
      refs: [{ kind: 'brief' as const, version: envelope.version }],
      decided: BRIEF_ASKS.flatMap((item) => {
        const value = input[item]?.trim()
        return value && value !== current?.body[item] ? [{ item, value }] : []
      }),
      logged: {
        kind: 'brief' as const,
        from: current?.version,
        to: envelope.version,
        summary,
      },
    }
  })
}

export async function formatOf(projectId: string): Promise<Format | undefined> {
  return (await readArtifact(projectId, 'brief'))?.body.format
}

export async function requireBrief(projectId: string): Promise<BriefBody> {
  const brief = await readArtifact(projectId, 'brief')
  if (!brief) throw notFound('This video')
  return brief.body
}
