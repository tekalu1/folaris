import { lazy, memo, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { dbToVolume } from '@shared/music'
import type { ClipKey, ClipValue } from '@shared/types'
import { editorTimeline } from '../../lib/tracks'
import type { AssetsBody, AudioBody, Beat, BeatSpec, Format, WorkKind } from '../../types'
import { FPS } from '../../types'
import type { ClipInput, TrackChange, TrackInput } from '../../lib/api'
import { spacePlays } from '../../lib/keyboard'
import { firstSong } from '@shared/scene-edit'
import { savedTimeline } from '@shared/tracks'
import { useMarks, type MarkSpot } from '../../lib/marks'
import type { Pencil, PencilMarks } from '../../lib/pencil'
import { Playhead, usePlayhead } from '../../lib/playhead'
import { mergePreviewBeats, previewStarts } from '../../lib/preview'
import { usePreviewMax } from '../../lib/preview-max'
import { drawnMark, usePreviewMark } from '../../lib/preview-mark'
import { sceneAt } from '../../lib/scene-time'
import { onPreviewStart, stop as stopPreview } from '../../lib/track-player'
import { clock } from '../../lib/tracks'
import { ErrorBoundary } from './ErrorBoundary'
import type { ObjectTools, PreviewPlayer } from '../../video/player'
import { captionOneLine } from '../../video/caption-text'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { Menu } from '../parts/Menu'
import { SceneSeekBar } from '../parts/SceneSeekBar'
import { Flash } from '../parts/motion/Flash'
import { Morph } from '../parts/motion/Morph'
import { Presence } from '../parts/motion/Presence'
import { Swap } from '../parts/motion/Swap'
import { FormatMenu, type FormatOps } from './FormatMenu'
import { MarkButton } from './MarkButton'
import { MarkLayer } from './MarkLayer'
import { ObjectLayer, type ObjectPick } from './ObjectLayer'
import { ShortScript, ShortScriptHead, ShortTracks, type ShortSong } from './ShortScript'
import { StudioTimeline, type SceneOps, type TimelineMark, type TimelineScene, type TimelineOps } from './StudioTimeline'

const XinemaPlayerView = lazy(() => import('../../video/xinema-preview').then((m) => ({ default: m.XinemaPlayerView })))

const SHAPE: Record<Format, { aspect: string; fill: string; fillSeek: string; column: string; columnMax: string }> = {
  '9:16': {
    aspect: 'aspect-[9/16]',
    fill: 'w-[min(100cqw,calc(100cqh*9/16))]',
    fillSeek: 'w-[min(100cqw,calc((100cqh-var(--sp-4)-var(--sp-1))*9/16))]',
    column: 'w-[min(calc((100cqh-var(--sz-wk-sub)-var(--sp-4)-var(--sp-1))*9/16),calc((100cqw-40*var(--sz-hair))/2))]',
    columnMax: 'w-[min(calc((100cqh-var(--sz-wk-sub)-var(--sp-4)-var(--sp-1))*9/16),100cqw)]',
  },
  '16:9': {
    aspect: 'aspect-[16/9]',
    fill: 'w-[min(100cqw,calc(100cqh*16/9))]',
    fillSeek: 'w-[min(100cqw,calc((100cqh-var(--sp-4)-var(--sp-1))*16/9))]',
    column: 'w-[min(calc((100cqh-var(--sz-wk-sub)-var(--sp-4)-var(--sp-1))*16/9),calc((100cqw-40*var(--sz-hair))/2))]',
    columnMax: 'w-[min(calc((100cqh-var(--sz-wk-sub)-var(--sp-4)-var(--sp-1))*16/9),100cqw)]',
  },
  '1:1': {
    aspect: 'aspect-[1/1]',
    fill: 'w-[min(100cqw,100cqh)]',
    fillSeek: 'w-[min(100cqw,calc(100cqh-var(--sp-4)-var(--sp-1)))]',
    column: 'w-[min(calc(100cqh-var(--sz-wk-sub)-var(--sp-4)-var(--sp-1)),calc((100cqw-40*var(--sz-hair))/2))]',
    columnMax: 'w-[min(calc(100cqh-var(--sz-wk-sub)-var(--sp-4)-var(--sp-1)),100cqw)]',
  },
  '4:5': {
    aspect: 'aspect-[4/5]',
    fill: 'w-[min(100cqw,calc(100cqh*4/5))]',
    fillSeek: 'w-[min(100cqw,calc((100cqh-var(--sp-4)-var(--sp-1))*4/5))]',
    column: 'w-[min(calc((100cqh-var(--sz-wk-sub)-var(--sp-4)-var(--sp-1))*4/5),calc((100cqw-40*var(--sz-hair))/2))]',
    columnMax: 'w-[min(calc((100cqh-var(--sz-wk-sub)-var(--sp-4)-var(--sp-1))*4/5),100cqw)]',
  },
}

function Frozen({ on, children }: { on: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.inert = on
  }, [on])
  return <div ref={ref} className="contents">{children}</div>
}

const PlayerView = memo(function PlayerView({
  projectId,
  beats,
  assets,
  format,
  voiceGainDb,
  frames,
  setPlayer,
}: {
  projectId: string
  beats: Beat[]
  assets?: AssetsBody
  format?: Format
  voiceGainDb?: number
  frames: number
  setPlayer: (p: PreviewPlayer | null) => void
}) {
  const { t } = useTranslation()
  return (
    <ErrorBoundary area={t('studio.track.video')} resetKey={projectId}>
      <Suspense fallback={null}>
        <XinemaPlayerView projectId={projectId} beats={beats} assets={assets} format={format} voiceGainDb={voiceGainDb} frames={frames} setPlayer={setPlayer} />
      </Suspense>
    </ErrorBoundary>
  )
})

interface StudioMakeProps extends TimelineOps {
  projectId: string
  beats: readonly BeatSpec[]
  resolvedBeats?: Beat[]
  assets?: AssetsBody
  audio?: AudioBody
  format?: Format
  voiceGainDb?: number
  busyBeats: readonly string[]
  voiceBusy: readonly string[]
  compact: boolean
  look: WorkKind
  selected?: string
  onPick: (clip?: string) => void
  pen: PencilMarks
  onPencil: (p: Pencil) => void
  voice: { name: string; speed: number }
  remake: { done: number; total: number } | null
  onChat?: () => void
  onAddTrack: (input: TrackInput) => Promise<string | null>
  onMoveTrack: (trackId: string, index: number) => void
  onRemoveTrack: (trackId: string) => void
  onSetTrack: (trackId: string, change: TrackChange) => Promise<boolean>
  onTools?: (tools: ObjectTools | null) => void
  playhead: Playhead
  onAddClip: (trackId: string, input: ClipInput) => void
  onClipKeys: (trackId: string, clipId: string, name: ClipValue, keys: ClipKey[]) => void
  exporting?: boolean
  sceneOps: SceneOps

  onUndo?: () => void
  onRedo?: () => void
  undoTip?: string
  undoBlocked?: string
  redoBlocked?: string
  redoTip?: string
  flash?: number
  flashTargets?: readonly string[]
  viewbar?: ReactNode
  readOnly?: boolean
  onRemakeAll: (what: 'image' | 'audio') => void
  remakeHeld: boolean
  formatOps: FormatOps
}

function Time({ playhead, total, compact }: { playhead: Playhead; total: number; compact: boolean }) {
  const now = usePlayhead(playhead, (p) => Math.floor(p.frame / FPS))
  return (
    <span className={`whitespace-nowrap text-ink-2 tabular-nums ${compact ? 'px-sp-1 text-12' : 'px-sp-2 text-13'}`}>
      {clock(now)} <span className="text-ink-4">{clock(total / FPS)}</span>
    </span>
  )
}

function PlayButton({ playhead, onToggle }: { playhead: Playhead; onToggle: () => void }) {
  const { t } = useTranslation()
  const playing = usePlayhead(playhead, (p) => p.playing)
  return (
    <Button
      icon={playing ? 'pause' : 'play'}
      lead={
        <Swap
          className="flex-none"
          active={playing ? 'pause' : 'play'}
          items={[
            { key: 'play', node: <Icon name="play" /> },
            { key: 'pause', node: <Icon name="pause" /> },
          ]}
        />
      }
      label={playing ? t('studio.pause') : t('studio.play')}
      kbd="Space"
      onClick={onToggle}
    />
  )
}

function MaxButton({ max, onToggle }: { max: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  return (
    <Button
      icon={max ? 'shrink' : 'expand'}
      lead={
        <Swap
          className="flex-none"
          active={max ? 'shrink' : 'expand'}
          items={[
            { key: 'expand', node: <Icon name="expand" /> },
            { key: 'shrink', node: <Icon name="shrink" /> },
          ]}
        />
      }
      label={max ? t('studio.restore') : t('studio.maximize')}
      kbd="F"
      onClick={onToggle}
    />
  )
}

export function StudioMake({
  projectId,
  beats,
  resolvedBeats,
  assets,
  audio,
  format,
  voiceGainDb,
  busyBeats,
  voiceBusy,
  compact,
  look,
  selected,
  onPick,
  pen,
  onPencil,
  voice,
  remake,
  onChat,
  onAddTrack,
  onMoveTrack,
  onRemoveTrack,
  onSetTrack,
  onTools,
  playhead,
  onAddClip,
  onClipKeys,
  onHold, onEditClip, onDeleteClip,
  exporting = false,
  sceneOps,
  onUndo,
  onRedo,
  undoTip,
  undoBlocked,
  redoBlocked,
  redoTip,
  flash,
  flashTargets,
  viewbar,
  readOnly = false,
  onRemakeAll,
  remakeHeld,
  formatOps,
}: StudioMakeProps) {
  const { t } = useTranslation()
  const remakeButton = useRef<HTMLButtonElement>(null)
  const [remakeMenu, setRemakeMenu] = useState(false)
  const remakeMenuId = useId()

  const merged = useMemo(() => mergePreviewBeats([...beats], assets, audio, resolvedBeats), [beats, assets, audio, resolvedBeats])
  const starts = useMemo(() => previewStarts(merged), [merged])
  const startsRef = useRef(starts)
  startsRef.current = starts
  const timeline = useMemo(() => editorTimeline(assets, merged), [assets, merged])
  const total = timeline.frames
  const fps = FPS

  const [player, setPlayer] = useState<PreviewPlayer | null>(null)
  useEffect(() => {
    if (!player) return
    if (playhead.frame > 0) player.seekTo(playhead.frame)
    playhead.set(playhead.frame, false)
    const onFrame = (e: { detail: { frame: number } }) => playhead.set(e.detail.frame, player.isPlaying())
    const onPlay = () => {
      playhead.set(player.getCurrentFrame(), true)
      stopPreview()
    }
    const onPause = () => playhead.set(player.getCurrentFrame(), false)
    player.addEventListener('frameupdate', onFrame)
    player.addEventListener('play', onPlay)
    player.addEventListener('pause', onPause)
    player.addEventListener('ended', onPause)
    return () => {
      player.removeEventListener('frameupdate', onFrame)
      player.removeEventListener('play', onPlay)
      player.removeEventListener('pause', onPause)
      player.removeEventListener('ended', onPause)
    }
  }, [player, playhead])
  useEffect(() => onPreviewStart(() => player?.pause()), [player])
  useEffect(() => () => stopPreview(), [])

  const togglePlay = useCallback(() => {
    if (!player) return
    if (player.isPlaying()) player.pause()
    else {
      if (player.getCurrentFrame() >= total - 1) player.seekTo(0)
      player.play()
    }
  }, [player, total])
  const seekFrame = useCallback(
    (frame: number) => {
      player?.seekTo(frame)
      playhead.set(frame)
    },
    [player, playhead],
  )
  const wasPlaying = useRef(false)
  const grab = () => {
    wasPlaying.current = player?.isPlaying() ?? false
    player?.pause()
  }
  const letGo = () => {
    if (wasPlaying.current) player?.play()
    wasPlaying.current = false
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!spacePlays(e, e.target)) return
      e.preventDefault()
      togglePlay()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay])

  const board = useMarks()
  const marking = board?.marking ?? false
  useEffect(() => {
    if (marking) player?.pause()
  }, [marking, player])
  const scene = Math.min(
    usePlayhead(playhead, (p) => sceneAt(startsRef.current, p.frame)),
    Math.max(0, merged.length - 1),
  )
  const sceneId = merged[scene]?.id
  const makeMark = usePreviewMark(format)
  const previewMarks = (board?.marks ?? []).flatMap((m) => (m.target.kind === 'preview' ? [{ ...m, target: m.target }] : []))
  const layerMarks = previewMarks.map((m) => ({ key: m.key, n: m.n, on: m.target.beatId === sceneId, ...drawnMark(merged.find((b) => b.id === m.target.beatId), m.target, format) }))
  const place = (spot: MarkSpot) => {
    if (!board) return
    const frame = playhead.frame
    const i = Math.min(sceneAt(starts, frame), merged.length - 1)
    const beat = merged[i]
    if (!beat) return
    player?.pause()
    const { target, label } = makeMark(beat, i, frame, spot)
    board.add(target, label)
  }
  const timelineMarks: TimelineMark[] = previewMarks.map((m) => ({ key: m.key, n: m.n, frame: Math.min(Math.max(0, total - 1), Math.round(m.target.time * fps)), label: m.label }))

  const scenes: TimelineScene[] = beats.map((b, i) => {
    const a = assets?.items?.[b.id]
    const voiceOnly = voiceBusy.includes(b.id)
    return {
      id: b.id,
      holdSec: b.holdSec,
      from: timeline.ends.get(b.id)?.from ?? starts[i] ?? 0,
      to: timeline.ends.get(b.id)?.to ?? starts[i + 1] ?? total,
      file: a?.status === 'ready' ? a.file : undefined,
      video: a?.mediaType === 'video',
      busy: busyBeats.includes(b.id) && !voiceOnly,
      voiceBusy: voiceOnly,
      caption: captionOneLine(b.caption.map((line) => line.text)),
      narration: b.narration,
      unverified: a?.unverified === true,
      sizeKeys: merged[i]?.keys?.w,
    }
  })
  const music = assets?.music ?? {}
  const trackList = timeline.tracks

  const objectTools = look === 'short' || exporting || marking ? undefined : player?.objects
  useEffect(() => {
    onTools?.(objectTools ?? null)
  }, [objectTools, onTools])
  useEffect(() => () => onTools?.(null), [onTools])
  const [picked, setPicked] = useState<ObjectPick | null>(null)
  useEffect(() => {
    if (!objectTools) setPicked(null)
  }, [objectTools])

  const short = look === 'short' && !exporting
  const [max, setMax] = usePreviewMax(projectId, !exporting)
  const fill = !short || (compact && max)
  const shape = SHAPE[format ?? '9:16']
  const fillClass = exporting ? shape.fillSeek : shape.fill

  const viewbarLayer = viewbar ? (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center px-sp-2">
      <div className="pointer-events-auto max-w-full overflow-x-auto">{viewbar}</div>
    </div>
  ) : null
  const picture = (
    <Morph
      data-preview=""
      className={`relative ${shape.aspect} overflow-hidden bg-stage ${fill ? fillClass : 'w-full'} ${compact ? 'rounded-md' : 'rounded-lg'} ${marking ? 'cursor-crosshair' : ''}`}
    >
      {merged.length > 0 || savedTimeline(assets, merged)?.tracks.length ? <PlayerView projectId={projectId} beats={merged} assets={assets} format={format} voiceGainDb={voiceGainDb} frames={total} setPlayer={setPlayer} /> : null}
      {objectTools && merged.length > 0 ? (
        <ObjectLayer tracks={trackList} playhead={playhead} total={total} tools={objectTools} format={format} picked={picked} onPick={setPicked} onGrab={() => player?.pause()} onSet={onSetTrack} />
      ) : null}
      {board && merged.length > 0 ? <MarkLayer marking={marking} marks={layerMarks} onPlace={place} compact={compact} /> : null}
      <Flash signal={flash ?? 0} targets={flashTargets} />

      <Presence show={!short && !marking && !readOnly} kind="fade" className="absolute top-sp-2 right-sp-2 z-10 w-max">
        <FormatMenu {...formatOps} format={format ?? '9:16'} look="chip" align="end" />
      </Presence>
    </Morph>
  )
  const seekbar = (className = '') => (
    <SceneSeekBar pieces={scenes} total={total} fps={fps} playhead={playhead} compact={compact} onSeek={seekFrame} onGrab={grab} onLetGo={letGo} className={className} />
  )
  const toolbar = (
    <Morph only="position" className={`flex h-wk-sub w-full flex-none items-center gap-sp-1 ${short ? '' : 'mx-auto max-w-[calc(800*var(--sz-hair))]'} ${compact && !short ? 'px-sp-2' : ''}`}>
      <PlayButton playhead={playhead} onToggle={togglePlay} />
      <Time playhead={playhead} total={total} compact={compact} />
      {compact ? null : <span className="text-12 whitespace-nowrap text-ink-3 tabular-nums">{t('studio.scene', { n: scene + 1 })}</span>}
      <span className="flex-1" />
      <Button icon="undo" label={undoTip ?? t('history.undo')} kbd="Ctrl+Z" blocked={undoBlocked} disabled={!onUndo && !undoBlocked} onClick={onUndo} />
      <Button icon="redo" label={redoTip ?? t('history.redo')} kbd="Ctrl+Shift+Z" blocked={redoBlocked} disabled={!onRedo && !redoBlocked} onClick={onRedo} />

      {exporting ? null : (
        <Button
          ref={remakeButton}
          icon="refresh"
          label={t('studio.remakeAll')}
          popup="menu"
          expanded={remakeMenu}
          controls={remakeMenu ? remakeMenuId : undefined}
          disabled={remakeHeld || beats.length === 0}
          onClick={() => setRemakeMenu((v) => !v)}
        />
      )}
      {exporting ? null : <MarkButton />}
      {exporting ? null : <MaxButton max={max} onToggle={() => setMax(!max)} />}
      {onChat ? <Button icon="sparkle" iconTone="ai" label={t('frame.chat')} onClick={onChat} /> : null}
      <Menu
        open={remakeMenu && !exporting}
        onClose={() => setRemakeMenu(false)}
        anchor={remakeButton}
        label={t('studio.remakeAll')}
        items={[
          { key: 'image', icon: 'image', label: t('studio.remakeAllImage'), onSelect: () => onRemakeAll('image') },
          { key: 'audio', icon: 'mic', label: t('studio.remakeAllVoice'), onSelect: () => onRemakeAll('audio') },
        ]}
        side="above"
        align="end"
        id={remakeMenuId}
      />
    </Morph>
  )
  if (short) {
    const song = firstSong({ tracks: trackList })
    const shortSongs: ShortSong[] = song?.musicId ? [{
      id: song.id, from: 0, to: scenes.length - 1, title: music[song.musicId]?.title ?? song.title ?? '',
      volume: dbToVolume(song.gainDb ?? 0),
    }] : []
    const script = (
      <ShortScript
        tracks={trackList} total={total} selected={selected} onPick={onPick}
        projectId={projectId}
        scenes={scenes}
        fps={fps}
        current={scene}
        compact={compact}
        onSeek={(i) => seekFrame(starts[i] ?? 0)}
        pen={pen}
        onPencil={onPencil}
        {...sceneOps}
      />
    )
    const tracks = <ShortTracks songs={shortSongs} voice={voice} remake={remake} pen={pen} onPencil={onPencil} />
    if (compact) {
      return (
        <div className={`relative flex min-h-0 flex-1 flex-col gap-sp-1 px-sp-3 pt-sp-1 pb-sp-2 ${max ? '' : 'overflow-y-auto'}`}>
          <Frozen on={readOnly}>
          <div className={max ? 'grid min-h-0 flex-1 place-items-center [container-type:size]' : 'grid flex-none grid-cols-2 gap-sp-2'}>
            {picture}
            <div className={max ? 'hidden' : 'relative min-w-0'}>
              <div className="absolute inset-0 flex flex-col">{script}</div>
            </div>
          </div>
          <div className="flex flex-none flex-col">
            {seekbar()}
            {toolbar}
          </div>
          <div className={max ? 'hidden' : 'contents'}>{tracks}</div>
          </Frozen>
          {viewbarLayer}
        </div>
      )
    }
    return (
      <div className="relative flex min-h-0 flex-1 flex-col px-sp-4 pt-sp-2 pb-sp-4">
        <div className="flex min-h-0 flex-1 justify-center gap-[calc(40*var(--sz-hair))] [container-type:size]">
          <Frozen on={readOnly}>
            <section aria-label={t('planDocs.tab.script')} className={`${max ? 'hidden' : 'flex'} w-[calc(440*var(--sz-hair))] min-w-0 shrink flex-col rounded-lg bg-panel pb-sp-3`}>
              <ShortScriptHead count={beats.length} seconds={total / fps} />
              {script}
              <div className="flex-none px-sp-3 pt-sp-3">{tracks}</div>
            </section>
          </Frozen>
          <div className={`relative flex flex-none flex-col ${max ? shape.columnMax : shape.column}`}>
            <Frozen on={readOnly}>
              {picture}
              {seekbar('mt-sp-1')}
              {toolbar}
            </Frozen>
            {viewbarLayer}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={`relative flex min-h-0 flex-1 flex-col ${compact ? '' : 'gap-sp-2 px-sp-4 pb-sp-4'}`}>
      <Frozen on={readOnly}>

      <div className={`relative grid min-h-0 flex-1 place-items-center [container-type:size] ${compact ? (max ? 'mt-sp-1' : 'mx-sp-3 mt-sp-1') : 'mt-sp-2'}`}>
        {exporting ? (
          <div className="flex flex-col">
            {picture}
            {seekbar('mt-sp-1')}
          </div>
        ) : (
          picture
        )}
      </div>

      {toolbar}

      {exporting ? null : (
      <div className={max ? 'hidden' : 'contents'}>
      <StudioTimeline
        projectId={projectId}
        scenes={scenes}
        tracks={trackList}
        total={total}
        fps={fps}
        playhead={playhead}
        marks={timelineMarks}
        compact={compact}
        onSeek={seekFrame}
        onGrab={grab}
        onLetGo={letGo}
        pen={pen}
        onPencil={onPencil}
        onAddTrack={onAddTrack}
        onMoveTrack={onMoveTrack}
        onRemoveTrack={onRemoveTrack}
        onAddClip={onAddClip}
        onClipKeys={onClipKeys}
        onHold={onHold} onEditClip={onEditClip} onDeleteClip={onDeleteClip} onSetTrack={onSetTrack}
        {...sceneOps}
      />
      </div>
      )}
      </Frozen>
      {viewbarLayer}
    </div>
  )
}
