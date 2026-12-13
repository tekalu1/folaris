import { dbToVolume } from '@shared/music'
import { CAPTION_COLORS } from '@shared/style'
import type { Band } from '@shared/bands'
import type { BriefMusic, CaptionColor, CaptionLine, ClipObject, Format, MusicTrack, Track, TrackKind, Voice } from '@shared/types'
import type { ClipInput, TrackChange } from '../../../lib/api'
import type { Pencil, PencilTab } from '../../../lib/pencil'
import type { Playhead } from '../../../lib/playhead'
import type { SceneChange } from '../../../lib/script-rows'
import type { RefChoice, SourceItem, SourceKind } from '../../../lib/sources'
import type { IconName } from '../../parts/Icon'


export const SOURCE_OF: Partial<Record<TrackKind, SourceKind>> = { image: 'image', video: 'video', sound: 'audio' }
export const TAB_ICON: Record<PencilTab, IconName> = { pic: 'image', voice: 'mic', cap: 'caption', bgm: 'music' }
export const VOICE_BARS = 20
export const LAB = 'mt-sp-2 flex items-center gap-sp-2 text-11 tracking-wide text-ink-3'
export const META = 'text-11 whitespace-nowrap tabular-nums'
const NEW_VOLUME = 55
export const CAP_COLORS = Object.keys(CAPTION_COLORS) as CaptionColor[]
export const BAND_SWITCHES = ['fadeIn', 'fadeOut', 'duck'] as const

export interface EditorScene {
  holdSec?: number
  showLength?: boolean
  id: string
  from: number
  to: number
  file?: string
  video: boolean
  narration: string
  caption: readonly CaptionLine[]
  silent: boolean
  query: string
  videoQuery: string
  voice?: string
  voiceId?: string
  voiceGainDb?: number
  unverified?: boolean
  refIds?: readonly string[]
}

interface EditorVoice {
  id?: string
  speed: number
  gainDb: number
}

export function changeOf(item: SourceItem): TrackChange {
  const ref = item.ref
  switch (ref.type) {
    case 'candidate':
      return { candidateId: ref.candidate.id }
    case 'attachment':
      return { attachmentId: ref.attachment.id }
    case 'clip':
      return { videoId: ref.clip.id }
    case 'track':
      return { musicId: ref.track.id }
  }
}

export interface TrackEditorProps {
  projectId: string
  format?: Format
  pencil: Pencil | null
  place: 'side' | 'sheet'
  scenes: readonly EditorScene[]
  references?: readonly RefChoice[]
  bands: readonly Band[]
  music: Readonly<Record<string, MusicTrack>>
  tracks: readonly Track[]
  voices: readonly Voice[]
  voice: EditorVoice
  voDirty: boolean
  onOpen: (p: Pencil) => void
  onPicture: (beatId: string, item: SourceItem) => Promise<boolean>
  onScene: (beatId: string, change: SceneChange) => Promise<boolean>
  onSong: (item: SourceItem) => Promise<string | null>
  onSongRemove: (trackId: string) => Promise<boolean>
  briefMusic?: BriefMusic
  onFirstSong?: (clipId: string, trackId?: string, gainDb?: number) => Promise<boolean>
  onBands: (next: Band[]) => void
  onTrack: (id: string, change: TrackChange) => Promise<boolean>
  onPreviewObject?: (trackId: string, clipId: string, object: ClipObject | null) => void
  onAddClip: (trackId: string, input: ClipInput) => Promise<string | null>
  onRemoveClip: (trackId: string, clipId: string) => void
  playhead: Playhead
  onVoice: (patch: { voiceId?: string; speed?: number; gainDb?: number }) => void
  onVoiceUndo: () => void
  onSample: (voiceId: string, speed: number) => Promise<string | null>
  onAsk: (text: string) => void
  onClose: () => void
}

export type BodyProps = Omit<TrackEditorProps, 'pencil' | 'place'> & { pencil: Pencil }

export interface SceneDraft {
  picKind: 'image' | 'video'
  picked: SourceItem | null
  text: string
  caption: string
  voiceId: string
  gainDb: number
  song: SourceItem | null
  colors: CaptionColor[]
  bgmOn: boolean
  volume: number
  fadeIn: boolean
  fadeOut: boolean
  duck: boolean
}

export function sceneDraft(scene: EditorScene | undefined, band: Band | undefined): SceneDraft {
  const caption = (scene?.caption ?? []).filter((l) => l.text.trim())
  return {
    picKind: scene?.video ? 'video' : 'image',
    picked: null,
    text: scene?.narration ?? '',
    caption: (scene?.caption ?? []).map((l) => l.text).join('\n'),
    colors: caption.map((l) => l.color ?? 'white'),
    voiceId: scene?.voiceId ?? '',
    gainDb: scene?.voiceGainDb ?? 0,
    song: null,
    bgmOn: band !== undefined,
    volume: band ? Math.round(dbToVolume(band.gainDb)) : NEW_VOLUME,
    fadeIn: band?.fadeIn ?? true,
    fadeOut: band?.fadeOut ?? true,
    duck: band?.duck ?? true,
  }
}

export const captionLines = (caption: string) =>
  caption
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
