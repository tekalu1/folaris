import { StudioCells } from '../parts/StudioCells'
import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { isObjectKind, objectInsertIndex } from '@shared/objects'
import { HOLD_SEC } from '@shared/length'
import { spanOf } from '@shared/clips'
import type { ClipKey, TrackKind } from '@shared/types'
import { fileUrl, thumbUrl, type ClipInput, type ClipEdit, type TrackChange, type TrackInput } from '../../lib/api'
import { type LineName, lineNames, nextClipSpan } from '../../lib/clip-lines'
import type { Pencil, PencilMarks } from '../../lib/pencil'
import { type Playhead, usePlayhead } from '../../lib/playhead'
import { sceneAt } from '../../lib/scene-time'
import { objectName } from '../../lib/object-name'
import { clock } from '../../lib/tracks'
import type { EditorClip, EditorTrack as Track } from '../../lib/tracks'
import { ClipCell } from './timeline/ClipCell'
import { Button } from '../parts/Button'
import { Icon, type IconName } from '../parts/Icon'
import { Menu } from '../parts/Menu'
import { At, Scrub, SeekArea } from '../parts/Timeline'
import { RowList } from '../parts/motion/RowList'
import { Spin } from '../parts/motion/Spin'
import { Turn } from '../parts/motion/Turn'
import { ValueRows, type ValueRowData } from './timeline/ValueRows'

export interface TimelineScene {
  holdSec?: number
  id: string
  from: number
  to: number
  file?: string
  video: boolean
  busy: boolean
  voiceBusy: boolean
  caption: string
  narration: string
  unverified: boolean
  sizeKeys?: readonly ClipKey[]
}

export interface SceneOps {
  onMoveScene: (index: number, to: number) => void
  onAddScene: (index: number, position: 'before' | 'after') => void
  onRemoveScene: (index: number) => void
}

export function sceneItems(
  t: ReturnType<typeof useTranslation>['t'],
  i: number,
  count: number,
  ops: SceneOps,
  onEdit: () => void,
  vertical = false,
): { key: string; icon: IconName; label: string; disabled?: boolean; onSelect: () => void }[] {
  return [
    { key: 'edit', icon: 'pencil', label: t('studio.trackEdit'), onSelect: onEdit },
    { key: 'earlier', icon: vertical ? 'up' : 'back', label: t('studio.sceneEarlier'), disabled: i <= 0, onSelect: () => ops.onMoveScene(i, i - 1) },
    { key: 'later', icon: vertical ? 'down' : 'arrow', label: t('studio.sceneLater'), disabled: i >= count - 1, onSelect: () => ops.onMoveScene(i, i + 1) },
    ...(i === 0 ? [{ key: 'prepend', icon: 'plus' as const, label: t('studio.scenePrepend'), onSelect: () => ops.onAddScene(i, 'before') }] : []),
    { key: 'add', icon: 'plus', label: t('studio.sceneAdd'), onSelect: () => ops.onAddScene(i, 'after') },
    { key: 'remove', icon: 'trash', label: t('studio.sceneRemove'), disabled: count <= 1, onSelect: () => ops.onRemoveScene(i) },
  ]
}

export interface TimelineMark {
  key: string
  n: number
  frame: number
  label: string
}

export interface TimelineOps {
  onHold?: (id: string, length: number | null) => void
  onEditClip?: (track: string, clip: string, action: ClipEdit) => Promise<{ id: string; clip: string } | undefined>
  onDeleteClip?: (track: string, clip: string) => void
}

interface StudioTimelineProps extends SceneOps, TimelineOps {
  onSetTrack?: (id: string, change: TrackChange) => void
  projectId: string
  scenes: readonly TimelineScene[]
  tracks: readonly Track[]
  total: number
  fps: number
  playhead: Playhead
  marks: readonly TimelineMark[]
  compact: boolean
  onSeek: (frame: number) => void
  onGrab: () => void
  onLetGo: () => void
  pen: PencilMarks
  onPencil: (p: Pencil) => void
  onAddTrack: (input: TrackInput) => Promise<string | null>
  onMoveTrack: (trackId: string, index: number) => void
  onRemoveTrack: (trackId: string) => void
  onAddClip: (trackId: string, input: ClipInput) => void
  onClipKeys(trackId: string, clipId: string, name: LineName, keys: ClipKey[]): void
}

const KINDS: readonly TrackKind[] = ['object2d', 'object3d', 'image', 'video', 'text', 'voice', 'sound']
const KIND_ICON: Record<TrackKind, IconName> = { image: 'image', video: 'film', text: 'type', voice: 'mic', sound: 'music', object2d: 'flat', object3d: 'cube' }
const KIND_SPAN: Record<TrackKind, readonly [number, number]> = { image: [1 / 6, 1 / 2], video: [1 / 3, 2 / 3], text: [0, 1 / 6], voice: [1 / 2, 2 / 3], sound: [0, 1 / 3], object2d: [0, 1], object3d: [0, 1] }
const KIND_ADD: Partial<Record<TrackKind, string>> = { object2d: 'studio.addObject2d', object3d: 'studio.addObject3d' }
// i18n-dynamic: studio.addObject
const NICE = [1, 2, 5, 10, 15, 30, 60, 120]
const LABEL_GAP = 56
const MARK_GAP = 20
const DRAG_START = 4

// i18n-dynamic: studio.track.
// i18n-dynamic: studio.kind.

interface Held {
  id: string
  order: string[]
  lift: number
}

function PlayheadLine({ playhead, total }: { playhead: Playhead; total: number }) {
  const frame = usePlayhead(playhead, (p) => p.frame)
  return (
    <At at={total > 0 ? frame / total : 0} className="top-0 bottom-sp-1 -ml-[calc(var(--sz-ph)/2)] w-ph rounded-pill bg-accent">
      <span className="absolute top-0 left-1/2 size-knob -translate-x-1/2 rounded-pill bg-accent" />
    </At>
  )
}

function Ticks({ total, width }: { total: number; width: number }) {
  if (total <= 0 || width <= 0) return null
  const pps = width / total
  const small = pps >= 5 ? 1 : 5
  const big = NICE.find((s) => s * pps >= LABEL_GAP) ?? NICE[NICE.length - 1]
  const out = []
  for (let s = 0; s <= total + 1e-6; s += small) {
    const lg = Math.round(s) % big === 0
    out.push(
      <At key={`t${s}`} at={s / total} className={lg ? 'bottom-0 h-tick-lg w-hair bg-ink-3' : 'bottom-0 h-tick w-hair bg-ink-4'} />,
    )
    if (lg && s < total - big * 0.5) {
      out.push(
        <At key={`l${s}`} at={s / total} className="top-0 ml-[calc(var(--sz-knob)/2+var(--sp-0))] text-11 leading-none whitespace-nowrap text-ink-3 tabular-nums">
          {clock(s)}
        </At>,
      )
    }
  }
  return <>{out}</>
}

export function StudioTimeline({
  projectId,
  scenes,
  tracks,
  total,
  fps,
  playhead,
  marks,
  compact,
  onSeek,
  onGrab,
  onLetGo,
  pen,
  onPencil,
  onAddTrack,
  onMoveTrack,
  onRemoveTrack,
  onAddClip,
  onClipKeys,
  onHold, onEditClip, onDeleteClip, onSetTrack,
  ...sceneOps
}: StudioTimelineProps) {
  const { t } = useTranslation()
  const over = useRef<HTMLDivElement>(null)
  const section = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = over.current
    if (!el) return
    const fit = () => setWidth(el.clientWidth)
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const seconds = total / fps
  const now = usePlayhead(playhead, (p) => Math.floor(p.frame / fps))
  const starts = scenes.map((s) => s.from).concat(total)
  const current = usePlayhead(playhead, (p) => sceneAt(starts, p.frame))
  const seek = (frac: number) => onSeek(Math.min(Math.max(0, total - 1), Math.round(frac * total)))
  useEffect(() => {
    if (!compact) return
    return playhead.subscribe(() => {
      const box = section.current
      if (!box || total <= 0) return
      const x = width * playhead.frame / total
      if (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth - 52) box.scrollLeft = Math.max(0, x - box.clientWidth / 3)
    })
  }, [compact, width, playhead, total])
  useEffect(() => {
    const box = section.current
    if (!box || !pen.track || !pen.clip) return
    const row = tracks.find(track => track.id === pen.track)
    const clip = row?.clips.find(c => c.id === pen.clip)
    if (!clip) return
    box.querySelector('[data-track="' + CSS.escape(pen.track) + '"]')?.firstElementChild?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (compact && seconds) box.scrollLeft = Math.max(0, width * clip.fromSec / seconds - box.clientWidth / 3)
  }, [pen.track, pen.clip, tracks, compact, width, seconds])
  const pxOf = (frames: number) => (total > 0 ? (frames / total) * width : 0)

  let prev = -Infinity
  const spread = [...marks]
    .sort((a, b) => a.frame - b.frame)
    .map((m) => {
      const x = pxOf(m.frame)
      const want = Math.max(x, prev + MARK_GAP)
      prev = want
      return { ...m, nudge: Math.round(want - x) }
    })

  const addButton = useRef<HTMLButtonElement>(null)
  const [adding, setAdding] = useState(false)
  const addMenuId = useId()
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const menuAnchor = useRef<HTMLElement | null>(null)
  const trackMenuId = useId()
  const handles = useRef(new Map<string, HTMLButtonElement>())
  const [toTop, setToTop] = useState(0)
  const [held, setHeld] = useState<Held | null>(null)

  const copies = tracks.filter(row => !row.main && row.clips.some(c => c.appearance === 'caption'))
  const nameOf = (track: Track) => track.name ?? (copies.includes(track) ? `${t('studio.track.caption')} ${copies.length - copies.indexOf(track) + 1}`
    : track.main && track.kind === 'text' ? t('studio.track.caption')
    : track.main && track.kind === 'video' ? t('studio.track.video') : track.soundKind === 'bgm' ? t('studio.track.bgm') : t(`studio.kind.${track.kind}`))
  const iconOf = (track: Track): IconName => (track.main || copies.includes(track)) && track.kind === 'text' ? 'caption' : KIND_ICON[track.kind]
  const heightOf = (track: Track) => track.kind === 'video' || track.kind === 'image' ? 'h-[calc(40*var(--sz-hair))]'
    : track.kind === 'voice' || track.kind === 'sound' ? 'h-[calc(28*var(--sz-hair))]' : 'h-[calc(22*var(--sz-hair))]'

  const [opened, setOpened] = useState<Record<string, { signature: string; open: boolean }>>({})
  const linesOf = (track: Track): ValueRowData[] => {
    if (seconds <= 0) return []
    const selected = pen.track === track.id ? pen.clip ?? track.clips[0]?.id : undefined
    const clips = selected ? track.clips.filter(c => c.id === selected) : track.clips
    return lineNames({ kind: track.kind, clips }).map(name => ({
      name,
      clips: clips.flatMap(clip => {
        const span = spanOf(clip, seconds)
        const keys = clip.keys?.[name]
        if (!span || !keys?.length) return []
        return [{ id: clip.id, from: span.fromSec / seconds, to: span.toSec / seconds,
          length: span.toSec - span.fromSec, keys, base: keys[0]!.v, ringed: selected === clip.id }]
      }),
    }))
  }
  const rows = new Map(tracks.map(track => [track.id, linesOf(track)]))
  const signature = (track: Track) => JSON.stringify([pen.track === track.id ? pen.clip : null, rows.get(track.id)?.map(r => r.name)])
  const isOpen = (track: Track) => {
    const saved = opened[track.id]
    if (saved?.signature === signature(track)) return saved.open
    return pen.track ? pen.track === track.id : !compact && !track.main
  }
  const foldable = tracks.filter(x => rows.get(x.id)?.length)
  const allOpen = foldable.length > 0 && foldable.every(isOpen)
  const openAll = () => setOpened(Object.fromEntries(foldable.map(x => [x.id, { signature: signature(x), open: !allOpen }])))
  const fold = (track: Track) => setOpened(o => ({ ...o, [track.id]: { signature: signature(track), open: !isOpen(track) } }))
  const addClip = (track: Track) => onAddClip(track.id, nextClipSpan(track.clips, seconds))
  const editOf = (track: Track) => () => {
    if (track.soundKind === 'bgm') return onPencil({ type: 'bgm' })
    if (track.main && track.kind === 'voice') return onPencil({ type: 'vo' })
    const clip = track.clips.find(c => c.scene === scenes[current]?.id) ?? track.clips[0]
    if (clip) openClip(track, clip)
    else addClip(track)
  }

  const focusSoon = (id: string, tries = 8) => {
    requestAnimationFrame(() => {
      const el = handles.current.get(id)
      if (el) el.focus({ preventScroll: true })
      else if (tries > 0) focusSoon(id, tries - 1)
    })
  }
  const at = (frac: number) => Math.round(frac * seconds * 10) / 10
  const add = async (input: TrackInput) => {
    const index = input.kind && isObjectKind(input.kind) ? objectInsertIndex(tracks) : 0
    const id = await onAddTrack({ ...input, index })
    if (!id) return
    setToTop((n) => n + 1)
    focusSoon(id)
  }
  const moveBy = (track: Track, d: number) => {
    const i = tracks.findIndex((x) => x.id === track.id)
    const j = i + d
    if (i < 0 || j < 0 || j >= tracks.length) return
    onMoveTrack(track.id, j)
  }
  const remove = (track: Track, fromMenu = false) => {
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>('[data-track]')?.dataset.track : undefined
    onRemoveTrack(track.id)
    if (fromMenu || focused === track.id) addButton.current?.focus({ preventScroll: true })
  }

  const startDrag = (e: ReactPointerEvent<HTMLButtonElement>, track: Track) => {
    if (e.button > 0 || !section.current) return
    e.preventDefault()
    const els = [...section.current.querySelectorAll<HTMLElement>('[data-track]')]
    const height = new Map(els.map((el) => [el.dataset.track ?? '', el.getBoundingClientRect().height]))
    const gap = els.length > 1 ? Math.max(0, els[1].getBoundingClientRect().top - els[0].getBoundingClientRect().bottom) : 0
    const topOf = (list: readonly string[], id: string) => {
      let y = 0
      for (const k of list) {
        if (k === id) return y
        y += (height.get(k) ?? 0) + gap
      }
      return y
    }
    const start = tracks.map((x) => x.id)
    const others = start.filter((k) => k !== track.id)
    const top0 = topOf(start, track.id)
    const y0 = e.clientY
    let moved = false
    let order = start
    const onMove = (ev: PointerEvent) => {
      const dy = ev.clientY - y0
      if (!moved && Math.abs(dy) < DRAG_START) return
      moved = true
      const y = top0 + dy
      let best = 0
      let bestGap = Infinity
      for (let k = 0; k <= others.length; k++) {
        const d = Math.abs(topOf([...others.slice(0, k), track.id, ...others.slice(k)], track.id) - y)
        if (d < bestGap) {
          bestGap = d
          best = k
        }
      }
      order = [...others.slice(0, best), track.id, ...others.slice(best)]
      setHeld({ id: track.id, order, lift: y - topOf(order, track.id) })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      if (!moved) return
      const to = order.indexOf(track.id)
      if (to !== start.indexOf(track.id)) onMoveTrack(track.id, to)
      setHeld(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const byId = new Map(tracks.map((x) => [x.id, x]))
  const shown = held ? held.order.flatMap((id) => byId.get(id) ?? []) : tracks
  const handleRef = (id: string) => (el: HTMLButtonElement | null) => {
    if (el) handles.current.set(id, el)
    else handles.current.delete(id)
  }

  const addItems = [
    ...KINDS.map((kind) => ({
      key: kind,
      icon: KIND_ICON[kind],
      label: t(KIND_ADD[kind] ?? `studio.kind.${kind}`),
      onSelect: () => void add({ kind, fromSec: at(KIND_SPAN[kind][0]), toSec: at(KIND_SPAN[kind][1]) }),
    })),

  ]
  const menuTrack = menuFor ? byId.get(menuFor) : undefined
  const menuIndex = menuTrack ? tracks.indexOf(menuTrack) : -1
  const trackItems = menuTrack
    ? [
        { key: 'edit', icon: 'pencil' as const, label: t('studio.trackEdit'), onSelect: editOf(menuTrack) },
        { key: 'clip', icon: 'plus' as const, label: t('studio.clipAdd', { name: nameOf(menuTrack) }), onSelect: () => addClip(menuTrack) },
        ...(rows.get(menuTrack.id)?.length
          ? [
              {
                key: 'lines',
                icon: 'chevron' as const,
                label: isOpen(menuTrack) ? t('studio.lineClose', { name: nameOf(menuTrack) }) : t('studio.lineOpen', { name: nameOf(menuTrack) }),
                onSelect: () => fold(menuTrack),
              },
            ]
          : []),
        { key: 'up', icon: 'up' as const, label: t('studio.trackUp'), disabled: menuIndex <= 0, onSelect: () => moveBy(menuTrack, -1) },
        { key: 'down', icon: 'down' as const, label: t('studio.trackDown'), disabled: menuIndex >= tracks.length - 1, onSelect: () => moveBy(menuTrack, 1) },
        { key: 'remove', icon: 'trash' as const, label: t('studio.trackRemove'), onSelect: () => remove(menuTrack, true) },
      ]
    : []

  const [sceneMenuFor, setSceneMenuFor] = useState<number | null>(null)
  const sceneMenuId = useId()
  const sceneMenuItems =
    sceneMenuFor !== null && sceneMenuFor < scenes.length
      ? sceneItems(t, sceneMenuFor, scenes.length, sceneOps, () => onPencil({ type: 'scene', index: sceneMenuFor, tab: 'pic' }))
      : []

  const [resize, setResize] = useState<{ index: number; length: number } | null>(null)
  const [menu, setMenu] = useState<{ track: Track; clip: EditorClip; at: number } | null>(null)
  const change = resize && scenes[resize.index] ? resize.length - (scenes[resize.index].to - scenes[resize.index].from) / fps : 0
  const shift = (i: number) => resize && i > resize.index ? change : 0
  const openClip = (track: Track, clip: EditorClip) => {
    onPencil({ type: 'track', id: track.id, clip: clip.id, tab: clip.role ? 'values' : 'piece' })
  }
  const clipItems = () => {
    if (!menu) return []
    const { track, clip, at } = menu
    const index = scenes.findIndex(s => s.from <= at * fps && at * fps < s.to)
    const edit = async (action: ClipEdit) => {
      const result = await onEditClip?.(track.id, clip.id, action)
      if (result) onPencil({ type: 'track', ...result })
    }
    const audio = track.kind === 'sound' || track.kind === 'voice'
    return [
      { key: 'duplicate', icon: 'layers' as const, label: t('studio.duplicate'), onSelect: () => void edit({ action: 'duplicate' }) },
      { key: 'split', icon: 'clock' as const, label: t('studio.split'), disabled: at <= clip.fromSec || at >= (clip.toSec ?? seconds), onSelect: () => void edit({ action: 'split', atSec: at }) },
      { key: 'front', icon: 'up' as const, label: t('studio.front'), disabled: audio, onSelect: () => void edit({ action: 'front' }) },
      { key: 'back', icon: 'down' as const, label: t('studio.sendBackward'), disabled: audio, onSelect: () => void edit({ action: 'back' }) },
      { key: 'scene', icon: 'link' as const, label: clip.scene ? t('studio.detach') : t('studio.attach', { n: index + 1 }), disabled: !!clip.role || (!clip.scene && index < 0),
        onSelect: () => void edit({ action: 'scene', scene: clip.scene ? null : scenes[index].id }) },
      { key: 'delete', icon: 'trash' as const, label: t('studio.deleteClip'), onSelect: () => onDeleteClip?.(track.id, clip.id) },
    ]
  }
  const laneOf = (track: Track) => track.clips.map((clip, n) => {
    const i = scenes.findIndex(s => s.id === clip.scene)
    const source = scenes.find(s => s.id === clip.beatId)
    const audio = track.kind === 'voice' || track.kind === 'sound'
    const visual = track.kind === 'video' || track.kind === 'image'
    const file = clip.file ?? (visual ? source?.file : undefined)
    const video = clip.file ? (clip.mediaType ?? track.kind) === 'video' : source?.video
    const text = clip.object && isObjectKind(track.kind) ? objectName(t, track.kind, clip.object) : clip.text ?? clip.title ?? source?.narration
    const action = clip.role === 'caption' ? t('pencil.editCap', { n: i + 1 })
      : clip.role === 'voice' ? t('pencil.editVoice', { n: i + 1 }) : t('studio.editClip', { name: nameOf(track), n: n + 1 })
    const owner = i < 0 ? t('studio.outside') : t('studio.scene', { n: i + 1 })
    const selected = (menu?.track.id === track.id && menu.clip.id === clip.id) || (pen.track === track.id && (pen.clip ?? track.clips[0]?.id) === clip.id)
      || (i >= 0 && (clip.role === 'visual' ? pen.scene === i && pen.caption === null && pen.voice === null : clip.role === 'caption' ? pen.caption === i : clip.role === 'voice' && pen.voice === i))
    const from = clip.fromSec + shift(i)
    const to = (clip.toSec ?? seconds) + shift(i) + (resize?.index === i && clip.lenSec === undefined && !audio ? change : 0)
    return (
      <ClipCell key={clip.id} from={from} to={to} min={clip.origin} max={i < 0 ? seconds : scenes[i].to / fps}
        total={seconds} width={width} compact={compact} scene={clip.scene} selected={selected}
        label={`${action} · ${owner} · ${text || (file ? clock(from) : t('studio.trackEmpty'))}`}
        audio={audio ? { seed: clip.id, url: file && fileUrl(projectId, file) } : undefined}
        onOpen={() => openClip(track, clip)}
        onMenu={anchor => { menuAnchor.current = anchor; setMenu({ track, clip, at: playhead.frame / fps }) }}
        onChange={range => onSetTrack?.(track.id, { clipId: clip.id, fromSec: range.from, toSec: range.to })}>
        {visual && file ? video ?
          <video src={fileUrl(projectId, file)} muted playsInline preload="metadata" aria-hidden="true" className="absolute inset-0 size-full object-cover" /> :
          <img src={thumbUrl(projectId, file, 160)} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
          : <Icon name={iconOf(track)} size="2xs" className="flex-none" />}
        {!visual && track.kind !== 'voice' && <span className="truncate">{text ?? nameOf(track)}</span>}
        {source?.unverified && visual && <span title={t('studio.unverified')} className="relative bg-kind-bg text-on-art"><Icon name="question" size="2xs" /></span>}
        {(visual && source?.busy || track.kind === 'voice' && source?.voiceBusy) && <Spin><Icon name="spinner" size="xs" /></Spin>}
        {clip.scene && !clip.role && <span className="relative ml-auto text-11">{i + 1}</span>}
      </ClipCell>
    )
  })

  const wideLabel = (track: Track, lifted: boolean) => {
    const name = nameOf(track)
    const edit = editOf(track)
    return (
      <div className="flex w-tl-lab flex-none px-sp-2">
        <div className={`group/lab relative flex min-w-0 flex-1 items-center gap-sp-1 rounded-sm text-12 ${lifted ? 'bg-raised-2 text-ink shadow-pop' : 'text-ink-3 hover:text-ink-2'}`}>
          {rows.get(track.id)?.length ? (
            <Button
              variant="badge"
              tone="ghost"
              icon="chevron"
              lead={
                <Turn on={isOpen(track)} angle={90}>
                  <Icon name="chevron" size="xs" />
                </Turn>
              }
              label={isOpen(track) ? t('studio.lineClose', { name }) : t('studio.lineOpen', { name })}
              expanded={isOpen(track)}
              onClick={() => fold(track)}
            />
          ) : null}
          <Button
            ref={handleRef(track.id)}
            variant="badge"
            tone="ghost"
            icon={iconOf(track)}
            lead={
              <span className="relative grid size-icon-sm flex-none place-items-center">
                <Icon name={iconOf(track)} size="sm" className={`absolute ${lifted ? 'opacity-0' : 'group-hover/lab:opacity-0 group-focus-visible/grip:opacity-0'}`} />
                <Icon name="grip" size="sm" className={`absolute ${lifted ? '' : 'opacity-0 group-hover/lab:opacity-100 group-focus-visible/grip:opacity-100'}`} />
              </span>
            }
            label={t('studio.moveTrack', { name })}
            kbd="↑ ↓"
            className="group/grip w-kind cursor-grab touch-none active:cursor-grabbing"
            onPointerDown={(e) => startDrag(e, track)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
              e.preventDefault()
              moveBy(track, e.key === 'ArrowUp' ? -1 : 1)
            }}
          />

          <span className="h-[1lh] min-w-0 flex-1 overflow-hidden [overflow-wrap:anywhere]">{name}</span>
          {lifted ? null : (
            <span className="absolute inset-y-0 right-0 flex items-center gap-sp-0 bg-panel pl-sp-1 pointer-fine:opacity-0 pointer-fine:group-focus-within/lab:opacity-100 pointer-fine:group-hover/lab:opacity-100">
              <Button variant="badge" tone="ghost" icon="pencil" label={t('studio.editTrack', { name })} onClick={edit} />
              <Button variant="badge" tone="ghost" icon="plus" label={t('studio.clipAdd', { name })} onClick={() => addClip(track)} />
              <Button variant="badge" tone="ghost" icon="trash" label={t('studio.removeTrack', { name })} onClick={() => remove(track)} />
            </span>
          )}
        </div>
      </div>
    )
  }

  const phoneLabel = (track: Track) => (
    <div className="flex w-tl-lab-ph flex-none items-center pl-sp-1">
      <Button
        ref={handleRef(track.id)}
        variant="badge"
        tone="ghost"
        icon={iconOf(track)}
        lead={<Icon name={iconOf(track)} size="xs" />}
        label={t('studio.trackMenu', { name: nameOf(track) })}
        popup="menu"
        expanded={menuFor === track.id}
        controls={menuFor === track.id ? trackMenuId : undefined}
        className="w-btn-sm"
        onClick={(e) => {
          menuAnchor.current = e.currentTarget
          setMenuFor((open) => (open === track.id ? null : track.id))
        }}
      />
    </div>
  )

  const items = shown.map((track) => {
    const lifted = held?.id === track.id
    return {
      key: track.id,
      lift: lifted ? held.lift : undefined,
      node: (
        <div data-track={track.id} className="flex flex-col">
          <div className={`flex ${heightOf(track)}`}>
            {compact ? phoneLabel(track) : wideLabel(track, lifted)}
            <SeekArea
              onSeek={seek}
              onGrab={onGrab}
              onLetGo={onLetGo}
              panY
              className={`relative min-w-0 flex-1 rounded-sm ${compact ? '!touch-auto' : ''} ${compact ? 'mr-sp-3' : 'mr-sp-4'} ${lifted ? 'shadow-pop' : ''}`}
            >
              {laneOf(track)}
            </SeekArea>
          </div>
          <ValueRows
            open={isOpen(track) && !lifted}
            rows={rows.get(track.id) ?? []}
            compact={compact}
            seek={seek}
            onGrab={onGrab}
            onLetGo={onLetGo}
            onKeys={(rowKey, clipId, keys) => onClipKeys(track.id, clipId, rowKey, keys)}
            onOpen={clipId => onPencil({ type: 'track', id: track.id, clip: clipId, tab: 'values' })}
          />
        </div>
      ),
    }
  })

  return (
    <section
      ref={section}
      aria-label={t('studio.timeline')}
      className="flex-none overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
    >
    <StudioCells compact={compact} seconds={seconds}>

      <div className={`relative flex-none ${compact ? 'h-[calc(24*var(--sz-hair))]' : 'h-[calc(36*var(--sz-hair))]'}`}>

        <span className={`absolute z-10 flex ${compact ? 'top-0 left-sp-1' : 'top-sp-2 left-sp-3'}`}>
          {compact ? (
            <Button
              ref={addButton}
              icon="plus"
              size="sm"
              label={t('studio.addTrack')}
              popup="menu"
              expanded={adding}
              controls={adding ? addMenuId : undefined}
              onClick={() => setAdding((v) => !v)}
            />
          ) : (
            <Button
              ref={addButton}
              icon="plus"
              size="sm"
              tone="ghost"
              tip={t('studio.addTrack')}
              popup="menu"
              expanded={adding}
              controls={adding ? addMenuId : undefined}
              onClick={() => setAdding((v) => !v)}
            >
              {t('studio.addTrackShort')}
            </Button>
          )}
        </span>
        {foldable.length > 0 ? (
          <span className={`absolute z-10 flex ${compact ? 'top-0 right-sp-3' : 'top-sp-2 left-[calc(var(--sz-tl-lab)-var(--sz-btn-sm))]'}`}>
            <Button icon="layers" size="sm" tone="ghost" label={allOpen ? t('studio.lineAllClose') : t('studio.lineAllOpen')} pressed={allOpen} onClick={openAll} />
          </span>
        ) : null}
        <div
          className={`absolute ${compact ? 'top-[calc(6*var(--sz-hair))] right-sp-3 left-tl-lab-ph h-[calc(18*var(--sz-hair))]' : 'top-[calc(10*var(--sz-hair))] right-sp-4 left-tl-lab h-[calc(22*var(--sz-hair))]'}`}
        >
          <SeekArea onSeek={seek} onGrab={onGrab} onLetGo={onLetGo} className="h-full">
            <Scrub
              label={t('studio.seek')}
              now={now}
              total={seconds}
              valueText={t('studio.seekValue', { now: clock(now), total: clock(seconds) })}
              onSeek={seek}
              className="h-full cursor-ew-resize rounded-xs"
            >
              <Ticks total={seconds} width={width} />
            </Scrub>
          </SeekArea>
        </div>
      </div>

      <div className="mt-sp-1 flex h-[calc(22*var(--sz-hair))] flex-none">
        <span className={`flex items-center gap-sp-1 px-sp-2 text-12 text-ink-3 ${compact ? 'w-tl-lab-ph justify-center' : 'w-tl-lab'}`}>
          <Icon name="layers" size="xs" />{!compact && t('studio.sceneRow')}
        </span>
        <div className={`relative min-w-0 flex-1 rounded-sm ${compact ? '!touch-auto' : ''} ${compact ? 'mr-sp-3' : 'mr-sp-4'}`}>
          {scenes.map((s, i) => (
            <ClipCell key={s.id} band={s.id} from={s.from / fps + shift(i)} to={s.to / fps + shift(i)}
              min={s.from / fps} max={s.from / fps + HOLD_SEC.max} width={width} compact={compact} total={seconds}
              selected={pen.scene === i || sceneMenuFor === i} label={t('studio.sceneMenu', { n: i + 1 })}
              onMenu={el => { menuAnchor.current = el; setSceneMenuFor(i) }}
              onOpen={() => onPencil({ type: 'scene', index: i, tab: 'pic' })}
              onPreview={length => setResize(length === null ? null : { index: i, length })}
              onChange={({ from, to }) => onHold?.(s.id, to - from)}>
              {i + 1}
              {(s.holdSec !== undefined || resize?.index === i) && <span title={t('studio.fixed')}><Icon name="pin" size="2xs" /></span>}
            </ClipCell>
          ))}
        </div>
      </div>
      <Menu open={!!menu} onClose={() => setMenu(null)} anchor={menuAnchor} label={t('studio.clipPick')} items={clipItems()} side="above" />

      <RowList
        items={items}
        toTop={toTop}
        className="flex min-h-0 flex-1 flex-col gap-sp-1 overflow-x-hidden overflow-y-auto overscroll-contain pt-sp-1 pb-[calc(6*var(--sz-hair))] [scrollbar-width:none]"
      />

      <div
        ref={over}
        className={`pointer-events-none absolute bottom-sp-1 z-20 ${compact ? 'top-[calc(6*var(--sz-hair))] right-sp-3 left-tl-lab-ph' : 'top-[calc(10*var(--sz-hair))] right-sp-4 left-tl-lab'}`}
      >
        <PlayheadLine playhead={playhead} total={total} />
        {spread.map((m) => (
          <At key={m.key} at={total > 0 ? m.frame / total : 0} nudge={m.nudge} className={`pointer-events-auto -translate-x-1/2 ${compact ? 'top-0' : 'top-sp-0'}`}>
            <Button variant="badge" tone="mark" icon="pin" lead={<span>{m.n}</span>} label={t('studio.markAt', { n: m.n, label: m.label })} onClick={() => onSeek(m.frame)} />
          </At>
        ))}
      </div>

      <Menu open={adding} onClose={() => setAdding(false)} anchor={addButton} label={t('studio.addTrack')} items={addItems} side="above" id={addMenuId} />
      <Menu
        open={menuTrack !== undefined}
        onClose={() => setMenuFor(null)}
        anchor={menuAnchor}
        label={menuTrack ? t('studio.trackMenu', { name: nameOf(menuTrack) }) : ''}
        items={trackItems}
        side="above"
        id={trackMenuId}
      />
      <Menu
        open={sceneMenuItems.length > 0}
        onClose={() => setSceneMenuFor(null)}
        anchor={menuAnchor}
        label={sceneMenuFor !== null ? t('studio.sceneMenu', { n: sceneMenuFor + 1 }) : ''}
        items={sceneMenuItems}
        side="above"
        id={sceneMenuId}
      />
    </StudioCells>
    </section>
  )
}
