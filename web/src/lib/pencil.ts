import type { EditorTrack } from './tracks'
import type { Band } from '@shared/bands'

export type PencilTab = 'pic' | 'voice' | 'cap' | 'bgm'

export const PENCIL_TABS: readonly PencilTab[] = ['pic', 'voice', 'cap', 'bgm']

export type Pencil =
  | { type: 'scene'; index: number; sceneId?: string; tab: PencilTab }
  | { type: 'vo' }
  | { type: 'bgm'; band?: string }
  | { type: 'track'; id: string; clip?: string; tab?: TrackTab }

export type TrackTab = 'piece' | 'values'

export const CAPTION_LIMIT = 16

export function captionLength(text: string): number {
  return text.replace(/\s/g, '').length
}

export function bandAt(bands: readonly Band[], index: number): Band | undefined {
  return bands.find((b) => b.from <= index && index <= b.to)
}

export function bandOf(p: Pencil | null, bands: readonly Band[]): Band | undefined {
  if (!p) return undefined
  if (p.type === 'scene') return p.tab === 'bgm' ? bandAt(bands, p.index) : undefined
  if (p.type === 'bgm') return (p.band ? bands.find((b) => b.id === p.band) : undefined) ?? bands[0]
  return undefined
}

export function newBandRange(p: Pencil, bands: readonly Band[], scenes: number): { from: number; to: number } {
  if (p.type === 'scene' && bands.length > 0) return { from: p.index, to: p.index }
  return { from: 0, to: Math.max(0, scenes - 1) }
}

export interface PencilMarks {
  scene: number | null
  voice: 'all' | number | null
  caption: number | null
  bgm: boolean
  band: string | null
  vo: boolean
  track: string | null
  clip: string | null
}

const NONE: PencilMarks = { scene: null, voice: null, caption: null, bgm: false, band: null, vo: false, track: null, clip: null }

export function marksOf(p: Pencil | null, bands: readonly Band[]): PencilMarks {
  if (!p) return NONE
  if (p.type === 'vo') return { ...NONE, voice: 'all', vo: true }
  if (p.type === 'track') return { ...NONE, track: p.id, clip: p.clip ?? null }
  if (p.type === 'bgm') return { ...NONE, bgm: true, band: bandOf(p, bands)?.id ?? null }
  if (p.tab === 'bgm') return { ...NONE, bgm: true, band: bandOf(p, bands)?.id ?? null }
  return {
    ...NONE,
    scene: p.index,
    voice: p.tab === 'voice' ? p.index : null,
    caption: p.tab === 'cap' ? p.index : null,
  }
}

export function selectedClip(tracks: EditorTrack[], clip?: string): Pencil | null {
  const row = clip && tracks.find(row => row.clips.some(c => c.id === clip))
  return row ? { type: 'track', id: row.id, clip } : null
}

export function shortTarget(tracks: EditorTrack[], ids: string[], p: Pencil) {
  if (p.type === 'bgm') return p.band
  if (p.type !== 'scene') return undefined
  const role = p.tab === 'pic' ? 'visual' : p.tab === 'cap' ? 'caption' : 'voice'
  for (const row of tracks) {
    if (!row.main) continue
    const clip = row.clips.find(c => c.role === role && c.scene === ids[p.index] && c.beatId === c.scene)
    if (clip) return clip.id
  }
}
