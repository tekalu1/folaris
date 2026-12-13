import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { isObjectKind } from '@shared/objects'
import type { ObjectKind } from '@shared/types'
import { clipHasPiece, spanOf } from '@shared/clips'
import { canvasOf } from '@shared/style'
import { textExtent } from '@video/Text'
import type { Clip, Format, Track } from '../../types'
import type { TrackChange } from '../../lib/api'
import { objectName } from '../../lib/object-name'
import { moved, nudged, placeAt, placeChange, placeOf, resized, samePlace, TEXT_SIZE, type ObjectPlace, type SizeRange } from '../../lib/object-drag'
import { usePlayhead, type Playhead } from '../../lib/playhead'
import type { ObjectTools } from '../../video/player'
import { useEscapeLayer } from '../parts/layer'
import { ObjectHandle, type HandleDrag } from '../parts/ObjectHandle'

export interface ObjectPick {
  id: string
  trackId: string
  before: ObjectPlace
}

interface ObjectLayerProps {
  tracks: readonly Track[]
  playhead: Playhead
  total: number
  tools: ObjectTools
  format?: Format
  picked: ObjectPick | null
  onPick: (pick: ObjectPick | null) => void
  onGrab: () => void
  onSet: (trackId: string, change: TrackChange) => Promise<boolean>
}

interface Live {
  id: string
  trackId: string
  place: ObjectPlace
  rel: number
}

const clipOf = (tracks: readonly Track[], id: string): Clip | undefined => {
  for (const track of tracks) {
    const clip = track.clips?.find((c) => c.id === id)
    if (clip) return clip
  }
  return undefined
}

type Grabbed = { kind: 'text'; extent: NonNullable<ReturnType<typeof textExtent>> } | { kind: 'object'; object: NonNullable<Clip['object']> }

const BLOCK = { d: 'M0 0H100V100H0Z', view: '0 0 100 100' }

const sizeOf = (track: Track): SizeRange | undefined => (track.kind === 'text' ? TEXT_SIZE : undefined)

export function ObjectLayer({ tracks, playhead, total, tools, format, picked, onPick, onGrab, onSet }: ObjectLayerProps) {
  const { t } = useTranslation()
  const canvas = useMemo(() => canvasOf(format), [format])
  const toHeight = canvas.width / canvas.height
  const layer = useRef<HTMLDivElement | null>(null)

  const objects = useMemo(
    () =>
      tracks.flatMap((track) =>
        (track.clips ?? []).flatMap((clip) => {
          const extent = track.kind === 'text' ? textExtent(clip, canvas) : null
          const what: Grabbed | null = extent
            ? { kind: 'text', extent }
            : clip.object && isObjectKind(track.kind)
              ? { kind: 'object', object: clip.object }
              : null
          if (!what || !clipHasPiece(track.kind, clip)) return []
          const span = spanOf(clip, total / canvas.fps)
          if (!span) return []
          const from = Math.round(span.fromSec * canvas.fps)
          const to = Math.min(total, Math.round(span.toSec * canvas.fps))
          return to > from ? [{ track, clip, what, from, to, size: sizeOf(track) }] : []
        }),
      ),
    [tracks, total, canvas],
  )
  const shown = usePlayhead(playhead, (p) =>
    objects
      .filter((o) => o.from <= p.frame && p.frame < o.to)
      .map((o) => o.clip.id)
      .join(' '),
  )
  const visible = useMemo(() => new Set(shown.split(' ').filter(Boolean)), [shown])
  const keyed = objects.some((o) => visible.has(o.clip.id) && (o.clip.keys?.x || o.clip.keys?.y || o.clip.keys?.w))
  usePlayhead(playhead, (p) => (keyed ? p.frame : 0))

  const relOf = (from: number) => Math.max(0, playhead.frame - from) / canvas.fps

  const [live, setLiveState] = useState<Live | null>(null)
  const liveRef = useRef<Live | null>(null)
  const setLive = (next: Live | null) => {
    liveRef.current = next
    setLiveState(next)
  }
  const dragBase = useRef<ObjectPlace | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const sending = useRef<{ count: number; last: Live | null }>({ count: 0, last: null })
  const stored = useRef(tracks)

  const placeNow = (id: string, clip: Clip, from: number) => (live?.id === id ? live.place : placeAt(clip, relOf(from)))

  const pick = (trackId: string, clip: Clip) => {
    if (picked?.id !== clip.id) onPick({ id: clip.id, trackId, before: placeOf(clip) })
  }

  const show = (trackId: string, id: string, place: ObjectPlace, rel: number) => {
    tools.draft(trackId, id, place)
    setLive({ id, trackId, place, rel })
  }

  const settle = () => {
    const l = liveRef.current
    if (!l) return
    const clip = clipOf(stored.current, l.id)
    if (!clip) setLive(null)
    else if (sending.current.count === 0 && samePlace(l.place, placeAt(clip, l.rel))) setLive(null)
    else tools.draft(l.trackId, l.id, l.place)
  }

  const save = (trackId: string, id: string, place: ObjectPlace, rel: number) => {
    sending.current = { count: sending.current.count + 1, last: { id, trackId, place, rel } }
    queue.current = queue.current.then(async () => {
      const clip = clipOf(stored.current, id)
      const ok = clip ? await onSet(trackId, { clipId: id, ...placeChange(clip, place, rel) }) : false
      sending.current = { ...sending.current, count: sending.current.count - 1 }
      const l = liveRef.current
      if (!ok && l?.id === id && samePlace(l.place, place)) {
        tools.draft(trackId, id, null)
        setLive(null)
      }
      settle()
    })
  }

  const release = (trackId: string, clip: Clip, place: ObjectPlace, rel: number) => {
    show(trackId, clip.id, place, rel)
    const { count, last } = sending.current
    const target = count > 0 && last?.id === clip.id ? last.place : placeAt(clip, rel)
    if (!samePlace(place, target)) save(trackId, clip.id, place, rel)
    else settle()
  }

  const drag = (trackId: string, clip: Clip, from: number, size?: SizeRange) => (d: HandleDrag) => {
    const id = clip.id
    if (!dragBase.current) {
      dragBase.current = liveRef.current?.id === id ? liveRef.current.place : placeAt(clip, relOf(from))
      onGrab()
    }
    const base = dragBase.current
    const rel = liveRef.current?.id === id ? liveRef.current.rel : relOf(from)
    const to = d.grip === 'move' ? moved(base, d.from, d.to, size) : resized(base, d.from, d.to, canvas, size)
    if (d.phase === 'move') {
      show(trackId, id, to, rel)
      return
    }
    dragBase.current = null
    release(trackId, clip, d.phase === 'cancel' ? base : to, rel)
  }

  const keyDown = (trackId: string, clip: Clip, from: number, size?: SizeRange) => (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const l = liveRef.current
    const rel = l?.id === clip.id ? l.rel : relOf(from)
    const place = nudged(l?.id === clip.id ? l.place : placeAt(clip, rel), e.key, e.shiftKey, size)
    if (!place) return
    e.preventDefault()
    show(trackId, clip.id, place, rel)
  }
  const keyUp = (trackId: string, clip: Clip, size?: SizeRange) => (e: KeyboardEvent<HTMLSpanElement>) => {
    const l = liveRef.current
    if (l?.id !== clip.id || !nudged(l.place, e.key, false, size)) return
    release(trackId, clip, l.place, l.rel)
  }

  useLayoutEffect(() => {
    stored.current = tracks
    settle()
  }, [tracks])

  useEffect(() => {
    if (picked && !visible.has(picked.id)) onPick(null)
  }, [picked, visible, onPick])

  useEscapeLayer(picked !== null, () => onPick(null))

  useEffect(() => {
    const picture = layer.current?.parentElement
    if (!picked || !picture) return
    const off = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('[data-object-handle]')) onPick(null)
    }
    picture.addEventListener('pointerdown', off)
    return () => picture.removeEventListener('pointerdown', off)
  }, [picked, onPick])

  const order = objects.filter((o) => visible.has(o.clip.id)).reverse()

  return (
    <div ref={layer} className="pointer-events-none absolute inset-0">
      {order.map((o) => {
        const { track, clip } = o
        const place = placeNow(clip.id, clip, o.from)
        const frame = (() => {
          if (o.what.kind === 'text') {
            return {
              x: place.x,
              y: place.y,
              w: (o.what.extent.width * place.w) / canvas.width,
              h: (o.what.extent.height * place.w) / canvas.height,
              grab: BLOCK,
              name: clip.text?.split('\n')[0]?.trim() ?? '',
            }
          }
          const box = tools.box(o.what.object)
          return {
            x: place.x + (place.w * (box.left + box.right)) / 2,
            y: place.y + (place.w * (box.top + box.bottom) * toHeight) / 2,
            w: place.w * (box.right - box.left),
            h: place.w * (box.bottom - box.top) * toHeight,
            grab: box.grab,
            name: objectName(t, track.kind as ObjectKind, o.what.object),
          }
        })()
        return (
          <ObjectHandle
            key={clip.id}
            x={frame.x}
            y={frame.y}
            w={frame.w}
            h={frame.h}
            grab={frame.grab}
            label={t('studio.objectMove', { name: frame.name })}
            picked={picked?.id === clip.id}
            onPick={() => pick(track.id, clip)}
            onDrag={drag(track.id, clip, o.from, o.size)}
            onKeyDown={keyDown(track.id, clip, o.from, o.size)}
            onKeyUp={keyUp(track.id, clip, o.size)}
          />
        )
      })}
    </div>
  )
}
