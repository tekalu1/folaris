import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { CAPTION, FPS, canvasOf } from '@shared/style'
import type { Canvas } from '@shared/style'
import type { Beat, Format, MarkTarget } from '../types'
import { headOf, placeKey, type MarkSpot } from './marks'

const CAPTION_LABEL = 24
const CAPTION_PAD = 0.02

function captionBox(beat: Beat, canvas: Canvas): { x0: number; x1: number; y0: number; y1: number } | null {
  const lines = beat.caption.filter((line) => line.text.trim()).length
  if (lines === 0) return null
  const half = (lines * CAPTION.fontSizePx * CAPTION.lineHeight) / canvas.height / 2
  const side = CAPTION.marginX / canvas.width
  return { x0: side, x1: 1 - side, y0: CAPTION.centerY - half - CAPTION_PAD, y1: CAPTION.centerY + half + CAPTION_PAD }
}

function onCaption(beat: Beat, spot: MarkSpot, canvas: Canvas): boolean {
  const box = captionBox(beat, canvas)
  if (!box) return false
  const cx = spot.x + (spot.w ?? 0) / 2
  const cy = spot.y + (spot.h ?? 0) / 2
  return cx >= box.x0 && cx <= box.x1 && cy >= box.y0 && cy <= box.y1
}

export function drawnMark(beat: Beat | undefined, target: Extract<MarkTarget, { kind: 'preview' }>, format?: Format): { spot: MarkSpot; frame?: Required<MarkSpot> } {
  const box = beat && target.layer === 'caption' && target.w === undefined ? captionBox(beat, canvasOf(format)) : null
  if (!box) return { spot: target }
  return { spot: { x: target.x, y: box.y0 }, frame: { x: box.x0, y: box.y0, w: box.x1 - box.x0, h: box.y1 - box.y0 } }
}

export function usePreviewMark(format?: Format): (beat: Beat, scene: number, frame: number, spot: MarkSpot) => { target: MarkTarget; label: string } {
  const { t } = useTranslation()
  return useCallback(
    (beat, scene, frame, spot) => {
      const caption = onCaption(beat, spot, canvasOf(format))
      const area = spot.w !== undefined && spot.h !== undefined
      const target: MarkTarget = { kind: 'preview', beatId: beat.id, scene: scene + 1, time: Math.round((frame / FPS) * 10) / 10, layer: caption ? 'caption' : 'image', x: spot.x, y: spot.y }
      if (area) Object.assign(target, { w: spot.w, h: spot.h })
      const text = headOf(beat.caption.map((line) => line.text.trim()).join(''), CAPTION_LABEL)
      // i18n-dynamic: mark.place.
      const place = t(`mark.place.${placeKey(spot)}`)
      let label: string
      if (caption) label = area ? t('mark.label.captionArea', { text }) : t('mark.label.caption', { text })
      else label = area ? t('mark.label.area', { place }) : t('mark.label.image', { place })
      return { target, label }
    },
    [t, format],
  )
}
