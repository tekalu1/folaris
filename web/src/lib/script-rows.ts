import type { Similarity } from '@shared/reference-similarity'
import { currentUses, matchingUses } from '@shared/reference-use'
import type { Reference, ReferenceUse } from '@shared/types'
import { sceneNumbers } from './reference-policy'
import { sceneAt } from './scene-time'
import { firstSong } from '@shared/scene-edit'
import type { EditorTrack, EditorClip } from './tracks'
import type { AssetsBody, AudioBody, BeatSpec, CaptionColor, CaptionLine, ScriptSentence } from '@shared/types'
import { estimateDurationSec } from '@shared/style'
import { DIRECTION_MAX, HOLD_SEC, holdOf } from '@shared/length'
import { beatSeconds } from './format'

export function referenceRows(refs: Reference[], uses: ReferenceUse[], sentences: ScriptSentence[], beats: BeatSpec[], matches?: Map<string, Similarity>) {
  if (!uses.length) return []
  const rows = beats.length
    ? beats.map(b => ({ id: b.id, sentence: b.sentenceId }))
    : sentences.map(s => ({ id: s.id, sentence: s.id }))
  return currentUses(matchingUses(refs, uses), sentences, beats).map(use => {
    const ref = refs.find(r => r.id === use.refId)!
    const source = sceneNumbers(ref.analysis?.scenes ?? [], use.sourceSceneIds)
    const ids = 'sentenceIds' in use.outcome ? use.outcome.sentenceIds : []
    const targets = rows.flatMap(({ id, sentence }, i) => sentence && ids.includes(sentence) ? [{ id, n: i + 1 }] : [])
    const similar = targets.some(t => matches?.has(t.id))
    const rewritten = !similar && sentences.some(s => s.rewritten && ids.includes(s.id))
    return { ...use, title: ref.title, source, targets, similar, rewritten }
  })
}

export type ReferenceRows = ReturnType<typeof referenceRows>

export interface ScriptRow {
  id: string
  scene: boolean
  silent: boolean
  text: string
  caption: readonly CaptionLine[]
  art?: string
  video: boolean
  start: number
  seconds: number
  voiceId?: string
  voiceGainDb?: number
  holdSec?: number
  direction?: string
}

export interface SceneChange {
  narration?: string
  caption?: CaptionLine[]
  voiceId?: string
  voiceGainDb?: number
  direction?: string
  holdSec?: number | null
}

function artOf(assets: AssetsBody | undefined, beatId: string): { art?: string; video: boolean } {
  const item = assets?.items[beatId]
  if (!item || item.status !== 'ready' || !item.file) return { video: false }
  return { art: item.file, video: item.mediaType === 'video' }
}

export function scriptRows(
  sentences: readonly ScriptSentence[],
  beats: readonly BeatSpec[],
  split: boolean,
  assets?: AssetsBody,
  audio?: AudioBody,
): { rows: ScriptRow[]; total: number } {
  let at = 0
  const rows: ScriptRow[] = split
    ? beats.map((beat) => {
        const start = at
        const seconds = beatSeconds(beat, audio)
        at += seconds
        const art = artOf(assets, beat.id)
        return {
          id: beat.id,
          scene: true,
          silent: beat.kind === 'interstitial',
          text: beat.narration,
          caption: beat.caption,
          art: art.art,
          video: art.video,
          start,
          seconds,
          voiceId: beat.voiceId,
          voiceGainDb: beat.voiceGainDb,
          holdSec: holdOf(beat.holdSec),
          direction: beat.direction,
        }
      })
    : sentences.map((sentence) => {
        const start = at
        const seconds = estimateDurationSec(sentence.text)
        at += seconds
        return { id: sentence.id, scene: false, silent: false, text: sentence.text, caption: [], video: false, start, seconds }
      })
  return { rows, total: at }
}

export function sceneChange(
  row: Pick<ScriptRow, 'text' | 'caption' | 'silent'>,
  draft: { text: string; caption: string; colors?: readonly CaptionColor[] },
): SceneChange {
  const change: SceneChange = {}
  const text = draft.text.trim()
  if (!row.silent && text && text !== row.text.trim()) change.narration = text
  const lines = draft.caption.split('\n').map((line) => line.trim()).filter(Boolean)
  const before = row.caption.map((line) => line.text.trim())
  const colorOf = (i: number): CaptionColor => draft.colors?.[i] ?? row.caption[i]?.color ?? 'white'
  const recolored = lines.some((_, i) => colorOf(i) !== (row.caption[i]?.color ?? 'white'))
  if (recolored || lines.join('\n') !== before.join('\n')) change.caption = lines.map((line, i) => ({ text: line, color: colorOf(i) }))
  return change
}

export function voiceChange(
  row: { voiceId?: string; voiceGainDb?: number },
  draft: { voiceId: string; gainDb: number },
): SceneChange {
  const change: SceneChange = {}
  if (draft.voiceId !== (row.voiceId ?? '')) change.voiceId = draft.voiceId
  if (draft.gainDb !== (row.voiceGainDb ?? 0)) change.voiceGainDb = draft.gainDb
  return change
}

export function directionChange(row: { direction?: string }, text: string): SceneChange {
  const next = text.trim().slice(0, DIRECTION_MAX)
  return next === (row.direction ?? '') ? {} : { direction: next }
}

export function lengthChange(row: { holdSec?: number }, draft: { fixed: boolean; sec: number }): SceneChange {
  if (!draft.fixed) return row.holdSec === undefined ? {} : { holdSec: null }
  const next = holdOf(draft.sec)
  if (next === undefined || next === row.holdSec) return {}
  return { holdSec: next }
}

export function readSec(text: string): number | null {
  const n = Number(text.trim())
  return text.trim() !== '' && Number.isFinite(n) && n >= HOLD_SEC.min && n <= HOLD_SEC.max ? n : null
}

export function applySceneChange<T extends Pick<BeatSpec, 'voiceId' | 'holdSec' | 'direction'>>(beat: T, change: SceneChange): T {
  const { holdSec, direction, ...rest } = change
  const next: T = { ...beat, ...rest }
  if (holdSec !== undefined) {
    if (holdSec === null) delete next.holdSec
    else next.holdSec = holdSec
  }
  if (direction !== undefined) {
    if (direction === '') delete next.direction
    else next.direction = direction
  }
  return next
}

export function toggleWord(value: string, word: string, join: string): string {
  const parts = value.split(/[、,，]\s*/).map((v) => v.trim()).filter(Boolean)
  const next = parts.includes(word) ? parts.filter((v) => v !== word) : [...parts, word]
  return next.join(join)
}

export function musicLine(music?: { mood?: string; words?: string }): string {
  return [music?.mood, music?.words].map((v) => (v ?? '').trim()).filter(Boolean).join('・')
}

export function shortRows(tracks: EditorTrack[], scenes: readonly { from: number; to: number }[], fps: number) {
  const starts = scenes.map(s => s.from).concat(scenes.at(-1)?.to ?? 0)
  const song = firstSong({ tracks })
  const rows = scenes.map(() => [] as { track: EditorTrack; clip: EditorClip }[])
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip === song || (track.main && clip.role && clip.scene && clip.scene === clip.beatId)) continue
      const index = sceneAt(starts, Math.round(clip.fromSec * fps))
      rows[index]?.push({ track, clip })
    }
  }
  return rows
}
