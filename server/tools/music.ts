import { updateSceneAssets } from './scene-edit'
import crypto from 'node:crypto'
import type { BriefBody, BriefMusic, MusicTempo, MusicTrack } from '../../shared/types'
import { MUSIC, nextMusicAddedAt } from '../../shared/music'
import { readArtifact } from '../artifacts/store'
import { projectFile } from '../lib/paths'
import { generateMusic } from '../providers/media'
import { roleSelection } from '../settings'
import { oneAtATime, savedAssets } from '../ops/common'
import { type ToolCtx, type ToolProgress, runTool } from './context'

export async function createTrack(
  ctx: ToolCtx,
  progress: ToolProgress,
  input: { prompt: string; title: string; cueBeatId?: string; keepInputs?: boolean },
) {
  const id = ctx.projectId
  return oneAtATime(id, async () => {
    const trackId = crypto.randomUUID(), file = `music/${trackId}.mp3`
    let made: Awaited<ReturnType<typeof generateMusic>>
    try {
      made = await generateMusic(input.prompt, projectFile(id, file))
    } catch (err) {
      throw err
    }
    progress.record({ model: made.model })
    let added!: MusicTrack
    const saved = await updateSceneAssets(
      id,
      { tool: 'generate_music', model: made.model, chatId: ctx.chatId },
      (current) => {
        added = { id: trackId, file, title: input.title, credit: made.credit, source: 'generated', addedAt: nextMusicAddedAt(current?.music) }
        return {
          ...current,
          items: current?.items ?? {},
          music: { ...current?.music, [trackId]: added },
          ...(input.cueBeatId ? { bgm: { ...current?.bgm, [input.cueBeatId]: { trackId, gainDb: MUSIC.defaultDb } } } : {}),
        }
      },
      input.keepInputs ? { keepInputs: true } : {},
    )
    return { ...savedAssets(saved.version, input.cueBeatId ? 'Added background music from the start' : 'Music created', input.title), result: added }
  })
}

const TEMPO_TITLE: Record<MusicTempo, string> = { slow: 'Slow', normal: 'Moderate', fast: 'Fast' }
const TEMPO_EN: Record<MusicTempo, string> = { slow: 'slow tempo', normal: 'moderate tempo', fast: 'fast, lively tempo' }

const MOOD_BY_WORDS: Array<{ words: RegExp; title: string; en: string }> = [
  { words: /\u843d\u3061\u7740|\u7a4f\u3084\u304b|\u9759\u304b|\u3084\u3055\u3057\u3044|\u512a\u3057\u3044|\u7652|\u306e\u3093\u3073\u308a/, title: 'Calm piano', en: 'calm, gentle, soft piano with light strings' },
  { words: /\u611f\u52d5|\u30a8\u30e2|\u5207\u306a|\u3057\u3063\u3068\u308a|\u30c9\u30e9\u30de|\u6ce3/, title: 'Warm piano', en: 'warm, emotional, cinematic piano' },
  { words: /\u6016|\u30db\u30e9\u30fc|\u4e0d\u6c17\u5473|\u30df\u30b9\u30c6\u30ea|\u8b0e|\u4e0d\u601d\u8b70/, title: 'Mysterious', en: 'mysterious, curious, light tension, ambient' },
  { words: /\u771f\u9762\u76ee|\u786c\u3044|\u30d5\u30a9\u30fc\u30de\u30eb|\u30d3\u30b8\u30cd\u30b9|\u5c02\u9580|\u77e5\u7684|\u8ad6\u7406|\u30cb\u30e5\u30fc\u30b9/, title: 'Focused', en: 'clean, focused, modern and understated' },
  { words: /\u660e\u308b|\u5143\u6c17|\u697d\u3057|\u30dd\u30c3\u30d7|\u8efd\u5feb|\u30ab\u30b8\u30e5\u30a2\u30eb|\u30b3\u30df\u30ab\u30eb|\u3086\u308b\u3044|\u89aa\u3057\u307f/, title: 'Upbeat', en: 'bright, upbeat, cheerful ukulele with light percussion' },
]
const MOOD_DEFAULT = { title: 'Light and easy', en: 'light, friendly, easygoing explainer-video background' }

function firstLine(text: string, max: number): string {
  return (text.split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find((l) => l.length > 0) ?? '').slice(0, max)
}

function bgmRequest(brief: Pick<BriefBody, 'theme' | 'tone' | 'music'>): { prompt: string; title: string } {
  const music: BriefMusic = brief.music ?? {}
  const mood = music.mood?.trim()
  const tone = brief.tone ?? ''
  const picked = mood ? undefined : (MOOD_BY_WORDS.find((m) => m.words.test(tone)) ?? MOOD_BY_WORDS.find((m) => m.words.test(brief.theme)) ?? MOOD_DEFAULT)
  const parts = [
    mood ?? picked!.title,
    ...(music.words?.trim() ? [music.words.trim()] : []),
    ...(music.tempo ? [TEMPO_TITLE[music.tempo]] : []),
  ]
  const title = parts.join(', ').slice(0, 60)
  const prompt = [
    'Instrumental background music for a short explainer video. No vocals.',
    `Mood: ${mood ?? picked!.en}.`,
    music.tempo ? `Tempo: ${TEMPO_EN[music.tempo]}.` : '',
    music.words?.trim() ? `Also: ${music.words.trim()}.` : '',
    firstLine(brief.theme, 80) ? `The video is about: ${firstLine(brief.theme, 80)}.` : '',
  ].filter(Boolean).join(' ').slice(0, 1500)
  return { prompt, title }
}

export async function makeBgm(ctx: ToolCtx): Promise<MusicTrack | null> {
  const id = ctx.projectId
  const brief = (await readArtifact(id, 'brief'))?.body
  if (!brief || brief.kind === 'studio') return null
  const first = (await readArtifact(id, 'beats'))?.body.beats.find((b) => b.kind === 'main')
  if (!first) return null
  if ((await readArtifact(id, 'assets'))?.body.bgm?.[first.id] !== undefined) return null
  if (!roleSelection('music').connection.key) return null

  const { prompt, title } = bgmRequest(brief)
  return runTool(ctx, 'make_bgm', { prompt }, 'Creating background music…', async (progress) => {
    progress.detail(title)
    const made = await createTrack(ctx, progress, { prompt, title, cueBeatId: first.id, keepInputs: true })
    return { ...made, detail: title }
  })
}
