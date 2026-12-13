import type { Reference, ReferenceAnalysis } from '@shared/types'
import { referenceScript } from '@shared/reference-script'

export type Part = ReferenceAnalysis['scenes'][number]['estimates'][number]
type Correction = NonNullable<Reference['corrections']>[number]
export type LayoutEdit = Omit<Correction, 'changes'> & { changes: Pick<Part, 'captions' | 'visuals'> | null }

export function layoutScenes(item: Reference) {
  const { scenes, unmatched } = referenceScript(item)
  const stale = new Set(unmatched)
  const fixed = new Set(item.corrections?.filter(c => !stale.has(c)).map(c => c.sceneId))
  return scenes.map(scene => ({ ...scene, fixed: fixed.has(scene.id) }))
}

export function originalAt(item: Reference, second: number, file?: string) {
  if (file) return { href: file + '#t=' + second, video: true }
  if (item.metadata?.availability !== 'public') return null
  const id = encodeURIComponent(item.metadata.videoId)
  const start = Math.floor(second)
  return {
    href: `https://www.youtube.com/watch?v=${id}&t=${start}s`,
    embed: `https://www.youtube-nocookie.com/embed/${id}?start=${start}`,
  }
}

export function placed(box: Part['captions'][number]['box'], position: 'top' | 'middle' | 'bottom') {
  const { x, width, height } = box ?? { x: 6, width: 88, height: 14 }
  const free = 100 - height
  return { x, width, height, y: free * ({ top: 0.1, middle: 0.5, bottom: 0.9 })[position] }
}

export function toggleFrame(visuals: Part['visuals'], kind: 'person' | 'diagram', description: string, index: number) {
  const box = kind === 'person' ? { x: 26, y: 40, width: 48, height: 54 } : { x: 20, y: 30, width: 60, height: 34 }
  if (index < 0) return [...visuals, { kind, description, box, motion: null }]
  return visuals.map((v, i) => i === index ? { ...v, box: v.box ? null : box } : v)
}
