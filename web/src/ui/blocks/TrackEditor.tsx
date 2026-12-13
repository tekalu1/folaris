import type { ValueChange } from '../../lib/clip-lines'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { volumeToDb } from '@shared/music'
import { isObjectKind, shownModelWeights, startObject, withModelLook, type ModelLook } from '@shared/objects'
import { lookNow, sameLook } from '@shared/text-look'
import type { Band } from '@shared/bands'
import type { Track, Clip, TimelineClip } from '@shared/types'
import { bandOf, newBandRange, PENCIL_TABS, type Pencil, type PencilTab, type TrackTab } from '../../lib/pencil'
import { sceneChange, voiceChange } from '../../lib/script-rows'
import { projectSources, type SourceItem } from '../../lib/sources'
import { stop as stopPreview } from '../../lib/track-player'
import { clock } from '../../lib/tracks'
import { FPS } from '../../types'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { useEscapeLayer } from '../parts/layer'
import { Presence } from '../parts/motion/Presence'
import { Swap } from '../parts/motion/Swap'
import { Segmented } from '../parts/Segmented'
import { ColorMenu } from './track-editor/ColorMenu'
import { Effects } from './track-editor/Effects'
import { BgmFace } from './track-editor/BgmFace'
import { CaptionFace } from './track-editor/CaptionFace'
import { BAND_SWITCHES, LAB, changeOf, SOURCE_OF, sceneDraft, TAB_ICON, type BodyProps, type EditorScene, type SceneDraft, type TrackEditorProps } from './track-editor/common'
import { ObjectFace } from './track-editor/ObjectFace'
import { PicFace } from './track-editor/PicFace'
import { TextFace } from './track-editor/TextFace'
import { VoFace } from './track-editor/VoFace'
import { SecField, ValueRow, ValuesFace } from './track-editor/ValuesFace'
import { VoiceFace } from './track-editor/VoiceFace'

// i18n-dynamic: studio.kind.
// i18n-dynamic: pencil.tab.


function EditorBody(props: BodyProps) {
  const { projectId, format, pencil, scenes, bands, music, tracks, voice, voDirty, onOpen, onAsk, onClose } = props
  const { t } = useTranslation()
  const sources = useMemo(() => projectSources(projectId, format), [projectId, format])
  const index = pencil.type === 'scene' ? pencil.index : -1
  const scene = index >= 0 ? scenes[index] : undefined
  const track = pencil.type === 'track' ? tracks.find((x) => x.id === pencil.id) : undefined
  const [band] = useState(() => (pencil.type === 'scene' ? bandOf({ type: 'scene', index: pencil.index, tab: 'bgm' }, bands) : bandOf(pencil, bands)))
  const start = useMemo(() => sceneDraft(scene, band), [scene, band])
  const [draft, setDraft] = useState<SceneDraft>(start)
  const put = (patch: Partial<SceneDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const [trackPicked, setTrackPicked] = useState<SourceItem | null>(null)
  const clips = track?.clips ?? []
  const selected = pencil.type === 'track' ? pencil.clip : undefined
  const clip: (Clip & Partial<TimelineClip>) | undefined = selected ? clips.find(c => c.id === selected) : clips[0]
  const owner = clip?.scene ? scenes.find(s => s.id === clip.scene) : undefined
  const isCaption = (c: Clip & Partial<TimelineClip>) => c.role === 'caption' && c.scene === scene?.id
  const captionRow = scene && tracks.find(row => row.clips?.some(isCaption))
  const caption = captionRow?.clips?.find(isCaption)
  const total = Math.max(0, ...scenes.map(s => s.to), ...tracks.flatMap(row => row.clips?.map(c => c.toSec ?? 0) ?? []))
  const entry: TrackTab = pencil.type === 'track' ? pencil.tab ?? 'piece' : 'values'
  const [choosing, setChoosing] = useState(entry === 'piece' && !clip?.file && !clip?.title && !clip?.role)
  const initialText = clip?.role === 'voice' ? owner?.narration ?? '' : clip?.text ?? ''
  const [trackText, setTrackText] = useState(initialText)
  const lookStart = lookNow(clip ?? caption ?? {})
  const [look, setLook] = useState(lookStart)
  const lookDirty = (track?.kind === 'text' || !!caption) && !sameLook(look, lookStart)
  const [saving, setSaving] = useState(false)
  const objectKind = track && isObjectKind(track.kind) ? track.kind : null
  const object = clip?.object ?? (objectKind ? startObject(objectKind) : null)
  const [candidate, setCandidate] = useState<string | null>(null)
  const [modelLook, setModelLook] = useState<ModelLook>({})
  const objectDirty = candidate !== null || Object.keys(modelLook).length > 0
  const modelWas = object && 'model' in object ? object.model : null
  const modelNow = modelWas ? withModelLook(modelWas, modelLook) : null
  const shownBytes =
    track && clip && object && modelNow
      ? shownModelWeights(tracks.map((x) => (x.id === track.id ? { ...x, clips: (x.clips ?? []).map((c) => (c.id === clip.id ? { ...clip, object: { ...object, model: modelNow } } : c)) } : x))).reduce((sum, w) => sum + w.estimatedBytes, 0)
      : undefined

  const tab: PencilTab | null = pencil.type === 'scene' ? pencil.tab : null
  const [shownTab, setShownTab] = useState(tab)
  const [dir, setDir] = useState(0)
  if (shownTab !== tab) {
    setDir(tab && shownTab ? Math.sign(PENCIL_TABS.indexOf(tab) - PENCIL_TABS.indexOf(shownTab)) : 0)
    setShownTab(tab)
  }

  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => close.current?.focus({ preventScroll: true }), [])
  useEffect(() => () => stopPreview(), [])

  const bgmDirty =
    draft.song !== null || draft.bgmOn !== start.bgmOn || (draft.bgmOn && (draft.volume !== start.volume || BAND_SWITCHES.some((k) => draft[k] !== start[k])))
  const sceneDirty = draft.picked !== null || draft.text.trim() !== start.text.trim() || draft.caption.trim() !== start.caption.trim() || draft.voiceId !== start.voiceId || draft.gainDb !== start.gainDb || bgmDirty
  const textDirty = trackText.trim() !== initialText.trim()
  const trackDirty = objectDirty || trackPicked !== null || textDirty || lookDirty
  const dirty = pencil.type === 'vo' ? voDirty : pencil.type === 'track' ? trackDirty : sceneDirty || lookDirty

  const commitBgm = async (): Promise<boolean> => {
    if (!bgmDirty) return true
    const songId = draft.song ? await props.onSong(draft.song) : (band?.trackId ?? null)
    if (draft.song && !songId) return false
    if (props.onFirstSong) {
      return props.onFirstSong(band?.id ?? '', draft.song ? songId ?? undefined : undefined,
        !band || draft.volume !== start.volume ? volumeToDb(draft.volume) : undefined)
    }
    const sound = { gainDb: volumeToDb(draft.volume), fadeIn: draft.fadeIn, fadeOut: draft.fadeOut, duck: draft.duck }
    let next: Band[]
    if (!draft.bgmOn) next = bands.filter((b) => b !== band)
    else if (band) next = bands.map((b) => (b === band ? { ...b, trackId: songId ?? b.trackId, ...sound } : b))
    else if (songId) {
      const range = newBandRange(pencil, bands, scenes.length)
      next = [...bands, { id: scenes[range.from]?.id ?? '', ...range, trackId: songId, ...sound }]
    } else return true
    props.onBands(next)
    return true
  }

  const decide = async () => {
    if (pencil.type === 'vo' || !dirty) return onClose()
    setSaving(true)
    let ok = true
    if (pencil.type === 'track' && track && clip) {
      if (clip.role && owner) {
        if (clip.role === 'visual' && trackPicked) ok = await props.onPicture(owner.id, trackPicked)
        if (clip.role !== 'visual' && textDirty) {
          const change = sceneChange({ text: owner.narration, caption: owner.caption, silent: owner.silent }, {
            text: clip.role === 'voice' ? trackText : owner.narration,
            caption: clip.role === 'caption' ? trackText : owner.caption.map(line => line.text).join('\n'),
          })
          if (Object.keys(change).length) ok = await props.onScene(owner.id, change)
        }
      }
      const content = clip.role ? {} : objectKind && objectDirty
        ? { object: { ...(candidate ? (candidate.startsWith('up:') ? { attachmentId: candidate.slice(3) } : { candidateId: candidate }) : {}), ...modelLook } }
        : trackPicked ? changeOf(trackPicked) : textDirty ? { text: trackText.trim() } : {}
      const change = { ...content, ...(lookDirty ? { look } : {}) }
      if (ok && Object.keys(change).length) ok = await props.onTrack(track.id, { clipId: clip.id, ...change })
    } else if (scene) {
      if (draft.picked) ok = await props.onPicture(scene.id, draft.picked)
      const change = {
        ...sceneChange({ text: scene.narration, caption: scene.caption, silent: scene.silent }, { text: draft.text, caption: draft.caption, colors: draft.colors }),
        ...(scene.silent ? {} : voiceChange({ voiceId: scene.voiceId, voiceGainDb: scene.voiceGainDb }, draft)),
      }
      if (ok && Object.keys(change).length > 0) ok = await props.onScene(scene.id, change)
      if (ok && captionRow && caption && lookDirty) ok = await props.onTrack(captionRow.id, { clipId: caption.id, look })
      if (ok) ok = await commitBgm()
    } else if (pencil.type === 'bgm') ok = await commitBgm()
    setSaving(false)
    if (ok) onClose()
  }
  const removeSong = async (trackId: string) => {
    await props.onSongRemove(trackId)
  }
  const undo = () => {
    if (pencil.type === 'vo') return props.onVoiceUndo()
    setDraft(start)
    setTrackPicked(null)
    setTrackText(initialText)
    setLook(lookStart)
    setCandidate(null)
    setModelLook({})
    if (track && clip) props.onPreviewObject?.(track.id, clip.id, null)
  }

  const voiceName = props.voices.find((v) => v.id === voice.id)?.name ?? props.voices[0]?.name ?? ''
  const trackName = clip?.role === 'caption' ? t('studio.track.caption') : clip?.role === 'visual' ? t('studio.track.video')
    : track && 'soundKind' in track && track.soundKind === 'bgm' ? t('studio.track.bgm') : track ? (track.name ?? t(`studio.kind.${track.kind}`)) : ''
  const title =
    pencil.type === 'scene'
      ? t('studio.scene', { n: index + 1 })
      : pencil.type === 'vo'
        ? t('pencil.voTitle')
        : pencil.type === 'bgm'
          ? t('studio.track.bgm')
          : trackName
  const sub =
    pencil.type === 'scene' && scene
      ? t('pencil.range', { from: clock(scene.from), to: clock(scene.to) })
      : pencil.type === 'track' && track
        ? clip ? t('studio.clipSpan', { n: clips.indexOf(clip) + 1 }) : trackName
        : t('pencil.whole')
  const ask = () =>
    onAsk(
      pencil.type === 'track'
        ? clip ? t('studio.askClip', { name: trackName, n: clips.indexOf(clip) + 1, time: clip.fromSec.toFixed(2) }) : t('studio.askTrack', { name: trackName })
        : pencil.type === 'vo'
          ? t('pencil.askVo')
          : pencil.type === 'bgm'
            ? t('pencil.askBgm')
            : t('pencil.askScene', { n: index + 1, part: t(`pencil.tab.${pencil.tab}`) }),
    )

  const bgmFace = <BgmFace short={!!props.onFirstSong} projectId={projectId} sources={sources} band={band} bands={bands} music={music} briefMusic={props.briefMusic} draft={draft} put={put} setDraft={setDraft} onRemove={(id) => void removeSong(id)} />
  const colorMenu = <ColorMenu projectId={projectId} tracks={tracks} color={look.color} onPick={color => setLook({ ...look, color })} />
  const sceneFace = (which: PencilTab, s: EditorScene): ReactNode => {
    if (which === 'pic') return <PicFace projectId={projectId} scene={s} sources={sources} references={props.references} draft={draft} put={put} />
    if (which === 'voice') return <VoiceFace projectId={projectId} scene={s} speed={voice.speed} voices={props.voices} voiceName={voiceName} draft={draft} put={put} onSample={props.onSample} />
    if (which === 'cap') return <CaptionFace projectId={projectId} scene={s} draft={draft} put={put} colorMenu={!props.onFirstSong && caption && colorMenu} />
    return bgmFace
  }

  let pane: ReactNode = null
  if (pencil.type === 'vo') pane = <VoFace voices={props.voices} voice={voice} onVoice={props.onVoice} onSample={props.onSample} />
  else if (pencil.type === 'bgm') pane = bgmFace
  else if (pencil.type === 'track' && objectKind && object)
    pane = (
      <ObjectFace
        projectId={projectId}
        kind={objectKind}
        object={object}
        pickedId={candidate}
        onPick={setCandidate}
        onPreview={(next) => {
          if (track && clip) props.onPreviewObject?.(track.id, clip.id, next)
        }}
        look={modelLook}
        onLook={setModelLook}
        shownBytes={shownBytes}
      />
    )
  else if (pencil.type === 'track' && track)
    pane = <TextFace colorMenu={colorMenu} projectId={projectId} format={format} track={track} picked={trackPicked} text={trackText} look={look} onPick={setTrackPicked} onText={setTrackText} onLook={(patch) => setLook((l) => ({ ...l, ...patch }))} />

  else if (scene && tab) pane = sceneFace(tab, scene)

  if (pencil.type === 'track' && track && clip) {
    const values = {
      clip, total: owner?.to ?? total, fps: FPS, playhead: props.playhead,
      onChange: (change: ValueChange) => void props.onTrack(track.id, { clipId: clip.id, ...change }),
    }
    const source = SOURCE_OF[track.kind]
    pane = (
      <div className="flex flex-col gap-sp-2">
        <ValuesFace track={track} {...values} />

        <span className={LAB}>{track.kind === 'text' ? t('studio.words') : trackName}</span>
        {source ? <details open={choosing} onToggle={event => setChoosing(event.currentTarget.open)}>
          <summary className="cursor-pointer truncate text-12">{trackPicked?.name ?? clip.title ?? owner?.query ?? trackName} · {t('studio.replaceClip')}</summary>
          {choosing && pane}
        </details> : pane}
        <Effects kind={track.kind} effects={clip.fx ?? []} onChange={fx => values.onChange({ fx })}
          renderValue={name => <ValueRow key={`${clip.id}:${name}`} name={name} {...values} />} />
      </div>
    )
  }
  if (selected && !clip) pane = null
  const remake = pencil.type === 'vo' && voDirty
  return (
    <>
      <div className="flex h-head flex-none items-center gap-sp-2 pr-sp-2 pl-sp-3">
        <div className="flex min-w-0 flex-1 flex-col leading-snug">
          <span className="h-[1lh] min-w-0 overflow-hidden font-med text-ink [overflow-wrap:anywhere]">{title}</span>
          <span className="text-11 text-ink-3 tabular-nums">{sub}</span>
        </div>
        <Button ref={close} icon="close" size="sm" label={t('studio.trackClose')} kbd="Esc" onClick={onClose} />
      </div>
      {scene?.showLength && (
        <div className="flex items-center gap-sp-2 px-sp-3 pb-sp-2">
          <SecField label={t('studio.duration')} value={scene.holdSec ?? scene.to - scene.from} onCommit={sec => void props.onScene(scene.id, { holdSec: Math.max(0.5, sec) })} />
          <Button icon="mic" size="sm" tone="ghost" disabled={!scene.holdSec || !scene.narration.trim()} onClick={() => void props.onScene(scene.id, { holdSec: null })}>{t('studio.follow')}</Button>
        </div>
      )}
      {pencil.type === 'scene' ? (
        <div className="flex-none px-sp-3 pb-sp-1">
          <Segmented
            label={t('pencil.tabs')}
            role="tab"
            spread
            items={PENCIL_TABS.filter(x => !props.onFirstSong || x !== 'bgm').map((x) => ({ value: x, icon: TAB_ICON[x], text: t(`pencil.tab.${x}`) }))}
            value={pencil.tab}
            onChange={(x) => onOpen({ ...pencil, tab: x })}
          />
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto p-sp-3 [scrollbar-width:thin]">
        <Presence key={tab ?? pencil.type} show appear={dir !== 0} kind="slide" from={dir > 0 ? 'right' : 'left'}>
          {pane}
        </Presence>
      </div>
      <div className="flex flex-none items-center gap-sp-1 px-sp-3 py-sp-2">
        <Button icon="sparkle" iconTone="ai" size="sm" tone="ghost" onClick={ask}>
          {t('studio.trackAsk')}
        </Button>
        <span className="flex-1" />
        <Button icon="undo" size="sm" tone="ghost" disabled={!dirty || saving} onClick={undo}>
          {t('studio.trackUndo')}
        </Button>
        <Button
          icon={remake ? 'refresh' : 'check'}
          size="sm"
          tone="primary"
          disabled={saving}
          onClick={() => void decide()}
          lead={
            <Swap
              className="flex-none"
              active={remake ? 'remake' : 'done'}
              items={[
                { key: 'done', node: <Icon name="check" size="sm" /> },
                { key: 'remake', node: <Icon name="refresh" size="sm" /> },
              ]}
            />
          }
        >
          {remake ? t('pencil.remake') : t('studio.trackDone')}
        </Button>
      </div>
    </>
  )
}

function labelOf(p: Pencil, t: ReturnType<typeof useTranslation>['t'], tracks: readonly Track[]): string {
  if (p.type === 'vo') return t('pencil.voDialog')
  if (p.type === 'bgm') return t('pencil.bgmDialog')
  if (p.type === 'scene') return t('studio.editScene', { n: p.index + 1 })
  const track = tracks.find((x) => x.id === p.id)
  return t('studio.editTrack', { name: track ? (track.name ?? t(`studio.kind.${track.kind}`)) : '' })
}

function bodyKey(p: Pencil): string {
  if (p.type === 'scene') return `scene:${p.index}`
  if (p.type === 'bgm') return `bgm:${p.band ?? ''}`
  if (p.type === 'track') return `track:${p.id}:${p.clip ?? ''}`
  return 'vo'
}

export function TrackEditor(props: TrackEditorProps) {
  const { pencil, place, onClose } = props
  const { t } = useTranslation()
  const last = useRef(pencil)
  if (pencil) last.current = pencil
  const shown = pencil ?? last.current
  const open = pencil !== null
  useEscapeLayer(open, onClose)
  const back = useRef<HTMLElement | null>(null)
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!open) return
    if (!back.current && document.activeElement instanceof HTMLElement) back.current = document.activeElement
    const el = back.current
    const panel = box.current
    return () => {
      back.current = null
      const now = document.activeElement
      if (el?.isConnected && (now === null || now === document.body || panel?.contains(now))) el.focus({ preventScroll: true })
    }
  }, [open])
  const body = shown ? <EditorBody key={props.projectId + bodyKey(shown)} {...props} pencil={shown} /> : null
  const label = shown ? labelOf(shown, t, props.tracks) : ''

  if (place === 'side')
    return (
      <aside ref={box} role="dialog" aria-label={label} className="flex h-full min-h-0 w-side max-w-full flex-col overflow-hidden rounded-lg bg-panel">
        {body}
      </aside>
    )

  return (
    <>
      <Presence show={open} kind="fade" className="absolute inset-0 z-30">
        <div aria-hidden="true" className="absolute inset-0 bg-scrim" onClick={onClose} />
      </Presence>
      <Presence show={open} kind="sheet" className="absolute inset-x-0 bottom-0 z-40 flex h-[72%] flex-col overflow-hidden rounded-t-xl bg-panel shadow-pop">
        <aside ref={box} role="dialog" aria-label={label} className="flex min-h-0 flex-1 flex-col">
          {body}
        </aside>
      </Presence>
    </>
  )
}
