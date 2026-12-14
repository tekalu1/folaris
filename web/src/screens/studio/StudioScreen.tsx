import { documentTitle } from '@shared/document-title'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import { editorTimeline } from '../../lib/tracks'
import { tracksOf } from '@shared/tracks'
import { BRIEF_ASKS, type AttachmentRef, type ClipKey, type ClipValue, type Decided, type Mark, type PlanMode, type ShownPick, type Voice, type WorkKind } from '@shared/types'
import type { ArtifactKind, Artifacts } from '../../types'
import { FPS } from '../../types'
import { Playhead } from '../../lib/playhead'
import { useStudio } from '../../lib/useStudio'
import { shortHistory } from '@shared/short-history'
import { historyKey } from '../../lib/keyboard'
import { MarksContext, useMarkBoard } from '../../lib/marks'
import { type Step, mainAction, stepOf, stepStatuses, visibleStages } from '../../lib/steps'
import { clockLabel, videoSeconds } from '../../lib/format'
import { type FlowStep, canEnter, flowStateOf, flowStepOf, isFlowStep, nextKeyOf } from '../../lib/flow'
import { changedRows, remakeOf, remakePlan, voiceRemakeIds } from '../../lib/remake'
import { api, fileUrl, type ClipInput } from '../../lib/api'
import { bandsFromCues, cuesFromBands, relabel } from '@shared/bands'
import { firstSong } from '@shared/scene-edit'
import { marksOf, selectedClip, shortTarget, type Pencil } from '../../lib/pencil'
import { mergePreviewBeats, previewStarts } from '../../lib/preview'
import { exportCoverFile } from '../../lib/export-cover'
import { referenceMatcher, type Similarity } from '@shared/reference-similarity'
import { referenceRows, type SceneChange } from '../../lib/script-rows'
import { ReferenceResults } from '../../ui/blocks/ReferenceResults'
import { ConnectionNotice, RunProgressPanel } from '../../ui/blocks/RunProgressPanel'
import { StatusLine } from '../../ui/blocks/StatusLine'
import { refChoices } from '../../lib/sources'
import { AppFrame } from '../../ui/blocks/AppFrame'
import { BriefDoc } from '../../ui/blocks/BriefDoc'
import type { FormatOps } from '../../ui/blocks/FormatMenu'
import { pendingPictures, remakableScenes } from '../../lib/format-scenes'
import { ChatPane, lastAutoRun, type ChatSeed, type PictureChoice, type PlanAuto } from '../../ui/blocks/ChatPane'
import { useNarrow } from '../../ui/blocks/narrow'
import { DocEmpty, PlanDocs, type PlanTab } from '../../ui/blocks/PlanDocs'
import { ExportPanel } from '../../ui/blocks/ExportPanel'
import { RefsDoc } from '../../ui/blocks/RefsDoc'
import { ReferencePlan } from '../../ui/blocks/ReferencePlan'
import { RemakeList } from '../../ui/blocks/RemakeList'
import { ResearchDoc } from '../../ui/blocks/ResearchDoc'
import { ScriptDoc } from '../../ui/blocks/ScriptDoc'
import { StudioMake } from '../../ui/blocks/StudioMake'
import { TrackEditor } from '../../ui/blocks/TrackEditor'
import type { EditorScene } from '../../ui/blocks/track-editor/common'
import type { ObjectTools } from '../../video/player'
import { WorkHead } from '../../ui/blocks/WorkHead'
import { HistoryPane } from '../../ui/blocks/HistoryPane'
import { Notice } from '../../ui/parts/Notice'
import { Button } from '../../ui/parts/Button'
import { Dialog } from '../../ui/parts/Dialog'
import { Icon } from '../../ui/parts/Icon'
import { Spin } from '../../ui/parts/motion/Spin'
import { Presence } from '../../ui/parts/motion/Presence'
import { tokenMs } from '../../ui/parts/motion/values'
import { sidePaneOf, type OpenPane } from '../../lib/side-pane'
import { useDocuments } from '../../lib/useDocuments'
import { hasVerifiedFindings } from '../../lib/bundle'
import { SourcesStep } from '../../ui/blocks/SourcesStep'
import { EvidenceDoc } from '../../ui/blocks/sources/Findings'

const SILENT_ROW_SEC = 3

export function StudioScreen() {
  const { t, i18n } = useTranslation()
  const { id = '', step: urlStep } = useParams()
  const navigate = useNavigate()
  const [lookPick, setLook] = useState<WorkKind | null>(null)
  const s = useStudio(id, lookPick)
  const atSources = urlStep === 'sources'
  const bundle = useDocuments(id, true)
  const evidence = hasVerifiedFindings(bundle.view)
  const look: WorkKind = lookPick ?? s.artifacts.brief?.body.kind ?? 'short'
  const short = look === 'short'
  const scope = short ? shortHistory(s.history?.changes ?? []) : undefined
  const canUndo = s.canUndo && (!scope || scope.change(s.history?.undoSeq))
  const canRedo = s.canRedo && (!scope || scope.change(s.history?.redoSeq))
  const historyBlocked = t('history.studioOnly')

  const [picked, setPicked] = useState<ArtifactKind | null>(null)
  const [pane, setPane] = useState<OpenPane>(null)
  const [sheetFace, setSheetFace] = useState<'chat' | 'history'>('chat')
  if (pane !== null && pane !== sheetFace) setSheetFace(pane)
  useEffect(() => {
    if (pane !== null || sheetFace === 'chat') return
    const timer = window.setTimeout(() => setSheetFace('chat'), tokenMs('dur-base'))
    return () => window.clearTimeout(timer)
  }, [pane, sheetFace])
  const [viewing, setViewing] = useState<number | null>(null)
  const [askRestore, setAskRestore] = useState<number | null>(null)
  const restoreAnchor = useRef<HTMLElement | null>(null)
  const askRestoreAt = (seq: number, anchor: HTMLElement) => {
    restoreAnchor.current = anchor
    setAskRestore(seq)
  }
  const [viewedArtifacts, setViewedArtifacts] = useState<Artifacts | null>(null)
  useEffect(() => {
    if (viewing === null) {
      setViewedArtifacts(null)
      return
    }
    let live = true
    setViewedArtifacts(null)
    api.historyAt(id, viewing).then(
      (res) => {
        if (live) setViewedArtifacts(res.artifacts)
      },
      () => {

      },
    )
    return () => {
      live = false
    }
  }, [id, viewing])
  const narrow = useNarrow()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (viewing !== null) return
      const kind = historyKey(e, e.target, { undo: canUndo, redo: canRedo })
      if (!kind) return
      e.preventDefault()
      if (kind === 'undo') void s.undoChange()
      if (kind === 'redo') void s.redoChange()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [s.undoChange, s.redoChange, canUndo, canRedo, viewing])
  const [noteClosed, setNoteClosed] = useState<string | null>(null)

  const stages = visibleStages(s.status)
  const fresh = !s.artifacts.research && !s.artifacts.script && !s.artifacts.beats
  const lastRun = s.status?.run
  const hasScript = (s.artifacts.script?.body.sentences.length ?? 0) > 0
  const hasBeats = (s.artifacts.beats?.body.beats.length ?? 0) > 0
  const heldBy = lastRun && (lastRun.stage !== 'research' || lastRun.state === 'running') ? lastRun.stage : undefined
  const resting: ArtifactKind = fresh ? 'brief' : hasScript && !hasBeats ? 'script' : (s.status?.current ?? 'brief')
  const view: ArtifactKind = picked ?? heldBy ?? resting
  const viewStage = stages.find((x) => x.kind === view)
  const onPlan = stepOf(view) === 'plan'
  const [refs, setRefs] = useState(false)
  const refsNext = useRef(false)
  useEffect(() => {
    setRefs(refsNext.current)
    refsNext.current = false
  }, [view])
  useEffect(() => setLook(null), [id])
  const [clipPick, setClipPick] = useState<string>()
  const [pencil, setPencil] = useState<Pencil | null>(null)
  const [playhead] = useState(() => new Playhead())
  const [objectTools, setObjectTools] = useState<ObjectTools | null>(null)
  const [voFrom, setVoFrom] = useState<{ id?: string; speed: number } | null>(null)
  const [remaking, setRemaking] = useState<Record<string, string> | null>(null)
  const [voices, setVoices] = useState<Voice[]>([])
  const savingVoice = useRef<Promise<unknown> | null>(null)
  const [chatSeed, setChatSeed] = useState<ChatSeed | undefined>(undefined)
  useEffect(() => {
    let live = true
    api.voices().then((list) => live && setVoices(list), () => undefined)
    return () => {
      live = false
    }
  }, [])
  useEffect(() => {
    setPencil(null)
    setClipPick(undefined)
    setVoFrom(null)
    setRemaking(null)
  }, [id])

  const sentences = useMemo(() => s.artifacts.script?.body.sentences ?? [], [s.artifacts.script])
  const beats = useMemo(() => s.artifacts.beats?.body.beats ?? [], [s.artifacts.beats])
  const research = s.artifacts.research?.body
  const assets = s.artifacts.assets?.body
  const audio = s.artifacts.audio?.body
  const render = s.artifacts.render?.body
  const brief = s.artifacts.brief?.body
  const [jump, setJump] = useState<{ id: string; version: number }>()
  const script = s.artifacts.script
  const match = useMemo(() => referenceMatcher(brief?.references ?? []), [brief?.references])
  const matches = useMemo(() => {
    const found = new Map<string, Similarity>()
    if (!brief?.references?.length) return found
    const lines = beats.length ? beats.map(b => ({ id: b.id, text: b.narration || b.caption.map(c => c.text).join(' ') })) : sentences
    for (const line of lines) {
      const hit = match(line.text)
      if (hit) found.set(line.id, hit)
    }
    return found
  }, [match, brief?.references, beats, sentences])
  const results = referenceRows(brief?.references ?? [], script?.body.referenceUses ?? [], sentences, beats, matches)
  const shownBeats = viewedArtifacts ? (viewedArtifacts.beats?.body.beats ?? []) : beats
  const shownAssets = viewedArtifacts ? viewedArtifacts.assets?.body : assets
  const shownAudio = viewedArtifacts ? viewedArtifacts.audio?.body : audio

  const secondsTotal = useMemo(() => videoSeconds(beats, tracksOf(assets), audio), [beats, assets, audio])
  const split = beats.length > 0
  const remake = remakeOf(s.status)
  const remakeView = useMemo(() => remakePlan(remake, beats), [remake, beats])
  const changed = useMemo(() => changedRows(remake), [remake])
  const [remakeAsk, setRemakeAsk] = useState(false)
  const [remade, setRemade] = useState<{ count: number; all: boolean; after?: string; run?: string } | null>(null)
  useEffect(() => setRemade(null), [id])

  const ids = useMemo(() => beats.map((b) => b.id), [beats])
  const bands = useMemo(() => bandsFromCues(ids, assets?.bgm), [ids, assets?.bgm])
  const voiceOf = (voiceId?: string) => voiceId ?? voices[0]?.id
  const voiceNow = { id: voiceOf(brief?.voice?.voiceId), speed: brief?.voice?.speed ?? 1, gainDb: brief?.voice?.gainDb ?? 0 }
  const voDirty = voFrom !== null && (voiceOf(voFrom.id) !== voiceNow.id || voFrom.speed !== voiceNow.speed)

  const markRemaking = (beatIds: string[]) =>
    setRemaking((prev) => ({ ...prev, ...Object.fromEntries(beatIds.map((bid) => [bid, audio?.items[bid]?.hash ?? ''])) }))
  const runBefore = useRef<string | undefined>(undefined)
  const [voiceRunId, setVoiceRunId] = useState<string | null>(null)
  useEffect(() => {
    if (remaking && lastRun?.stage === 'beats' && lastRun.runId !== runBefore.current) setVoiceRunId(lastRun.runId)
  }, [remaking, lastRun?.stage, lastRun?.runId])
  const remakeVoices = async (from: { id?: string; speed: number } | null = voFrom, madeOnly = false) => {
    const includeOwn = from === null || from.speed !== voiceNow.speed
    const targets = voiceRemakeIds(beats, includeOwn, madeOnly ? audio?.items ?? {} : undefined)
    if (targets.length === 0) return
    runBefore.current = lastRun?.runId
    markRemaking(targets)
    await savingVoice.current
    await s.runBeats(targets, 'audio')
  }
  const voiceBusy = useMemo(
    () => (remaking ? Object.keys(remaking).filter((bid) => (audio?.items[bid]?.hash ?? '') === remaking[bid]) : []),
    [remaking, audio],
  )
  const voiceRemake = remaking ? { done: Object.keys(remaking).length - voiceBusy.length, total: Object.keys(remaking).length } : null
  const pictureBusy = useMemo(() => (remaking ? s.busyBeats.filter((bid) => !(bid in remaking)) : s.busyBeats), [remaking, s.busyBeats])
  const beatsRunning = s.runningStage?.kind === 'beats'
  const sawRunning = useRef(false)
  useEffect(() => {
    if (!remaking) {
      sawRunning.current = false
      return
    }
    if (voiceBusy.length === 0) return setRemaking(null)
    if (beatsRunning) {
      sawRunning.current = true
      return
    }
    const timer = setTimeout(() => setRemaking(null), sawRunning.current ? 1500 : 8000)
    return () => clearTimeout(timer)
  }, [remaking, voiceBusy.length, beatsRunning])

  const go = (next: Pencil | null) => {
    if (short && (next?.type === 'track' || (next?.type === 'scene' && next.tab === 'bgm'))) return
    if (next) setClipPick(short ? shortTarget(tracks, ids, next) : undefined)
    if (pencil?.type === 'vo' && next?.type !== 'vo') {
      if (voDirty) void remakeVoices()
      setVoFrom(null)
    }
    if (next?.type === 'vo' && pencil?.type !== 'vo') setVoFrom({ id: brief?.voice?.voiceId, speed: brief?.voice?.speed ?? 1 })
    if (next && narrow) setPane(null)
    if (next?.type === 'track' && next.tab !== 'values') {
      const row = tracks.find(r => r.id === next.id)
      const clip = next.clip ? row?.clips.find(c => c.id === next.clip) : row?.clips[0]
      const index = beats.findIndex(b => b.id === clip?.scene)
      if (clip?.role && index >= 0) {
        setPencil({ type: 'scene', index, tab: clip.role === 'visual' ? 'pic' : clip.role === 'caption' ? 'cap' : 'voice' })
        return
      }
    }
    setPencil(next?.type === 'scene' ? { ...next, sceneId: ids[next.index] } : next)
  }
  const tracks = useMemo(() => editorTimeline(assets, mergePreviewBeats([...beats], assets, audio)).tracks, [assets, beats, audio])
  const song = firstSong({ tracks })
  const shortBands = song?.musicId ? [{
    id: song.id, trackId: song.musicId, gainDb: song.gainDb ?? 0, from: 0, to: ids.length - 1,
    fadeIn: false, fadeOut: false, duck: !!song.duck,
  }] : []
  const selection = useMemo(() => selectedClip(tracks, clipPick), [tracks, clipPick])
  useEffect(() => {
    if (clipPick && !selection) setClipPick(undefined)
  }, [clipPick, selection])
  const lost = (short && pencil?.type === 'bgm' && pencil.band !== song?.id) || pencil?.type === 'track' && !tracks.some(x => x.id === pencil.id && (!pencil.clip || x.clips.some(c => c.id === pencil.clip)))
  useEffect(() => {
    if (lost) setPencil(null)
    else if (pencil?.type === 'scene' && pencil.sceneId) {
      const index = ids.indexOf(pencil.sceneId)
      if (index !== pencil.index) setPencil(index < 0 ? null : { ...pencil, index })
    }
  }, [lost, ids, pencil])
  const pen = marksOf(!short && selection ? selection : pencil, short ? shortBands : bands)
  const switchLook = (next: WorkKind) => {
    if (look === next) return
    go(null)
    setPane(null)
    if (next === 'short') {
      setViewing(null)
      setAskRestore(null)
      setClipPick(undefined)
    }
    setLook(next)
  }
  const voiceName = voices.find((v) => v.id === voiceNow.id)?.name ?? ''
  const sampleVoice = async (voiceId: string, speed: number) => {
    try {
      const { file } = await api.sampleVoice(id, voiceId, speed)
      return fileUrl(id, file)
    } catch {
      return null
    }
  }
  const scriptFrom = useRef<{ id?: string; speed: number } | null>(null)
  const onScriptVoice = (patch: { voiceId?: string; speed?: number; gainDb?: number }) => {
    scriptFrom.current ??= { id: brief?.voice?.voiceId, speed: brief?.voice?.speed ?? 1 }
    savingVoice.current = s.saveBrief(patch)
  }
  const onScriptVoiceSettle = () => {
    const from = scriptFrom.current
    scriptFrom.current = null
    if (from && (voiceOf(from.id) !== voiceNow.id || from.speed !== voiceNow.speed)) void remakeVoices(from, true)
  }
  const onScriptScene = async (beatId: string, change: SceneChange) => {
    const ok = await s.saveScene(beatId, change)
    if (ok && change.voiceId !== undefined && audio?.items[beatId]) {
      markRemaking([beatId])
      void s.runBeats([beatId], 'audio')
    }
  }

  //
  const target = mainAction(s.status)
  const blocked = false
  const planStep = stepStatuses(s.status).find((x) => x.step === 'plan')
  const agentAt = s.status?.agent
  const running = s.runningStage
  const quietRun = lastRun?.runId === voiceRunId && (lastRun.state === 'running' || lastRun.state === 'done')
  const progressRun = lastRun && !quietRun && (lastRun.state === 'running' || view === lastRun.stage && (lastRun.state !== 'done' || viewStage?.state === 'done')) ? lastRun : undefined
  const disconnected = s.connection.state === 'offline' || s.connection.state === 'connecting'

  const cancelledNote =
    s.cancelledRun && s.cancelledRun.runId !== noteClosed ? s.cancelledRun : null

  useEffect(() => {
    if (running && !(remaking && running.kind === 'beats' && stepOf(view) === 'plan')) setPicked(running.kind)
  }, [running?.kind, lastRun?.runId])

  const [planView, setPlanView] = useState<ArtifactKind | null>(null)
  useEffect(() => {
    if (stepOf(view) === 'plan') setPlanView(view)
  }, [view])

  const openKind = (kind: ArtifactKind) => setPicked(kind)

  const openStep = (step: Step) => {
    if (step === 'make') return openKind('beats')
    if (step === 'video') return openKind('render')
    const fallback: ArtifactKind = sentences.length > 0 ? 'script' : research ? 'research' : 'brief'
    openKind(planView && stages.some((x) => x.kind === planView) ? planView : fallback)
  }

  const openChat = () => {
    setPane('chat')
    void s.openLatestChat()
  }

  const openAgentChat = (chatId: string) => {
    setPane('chat')
    void s.selectChat(chatId)
  }

  const marks = useMarkBoard({
    onAdd: () => {
      if (!narrow && !onPlan && pane !== 'chat') openChat()
    },
    sendMarks: (list) => void s.send('', [], list),
  })
  const markStep = stepOf(view)
  const endMarking = marks.end
  useEffect(() => endMarking(), [markStep, endMarking])

  const shownTurn = useRef<string | null>(null)
  useEffect(() => {
    if (!agentAt) return
    const key = `${agentAt.chatId}:${agentAt.startedAt}`
    if (shownTurn.current === key) return
    shownTurn.current = key
    if (s.chatId !== agentAt.chatId || pane !== 'chat') openAgentChat(agentAt.chatId)
  }, [agentAt?.chatId, agentAt?.startedAt])

  const viewStep = flowStepOf(view)
  const shownStep: FlowStep = atSources ? 'sources' : viewStep
  const flow = flowStateOf({ step: shownStep, status: s.status, hasScript, hasBeats, hasRender: !!render, evidence })

  const enterStep = (step: Exclude<FlowStep, 'sources'>) => openStep(step === 'export' ? 'video' : step)

  const askPlan = () => (agentAt ? openAgentChat(agentAt.chatId) : openChat())

  const synced = useRef<{ id: string; url?: string; view?: FlowStep } | null>(null)
  const ready = !s.loading && !!s.project

  useEffect(() => {
    if ((narrow || onPlan) && ready) void s.openLatestChat()
  }, [narrow, onPlan, ready])
  useEffect(() => {
    if (!ready) return
    const last = synced.current?.id === id ? synced.current : null
    const settle = (step: FlowStep) => {
      synced.current = { id, url: step, view: step === 'sources' ? viewStep : step }
    }
    if (!last || urlStep !== last.url) {
      if (urlStep === 'sources') return settle('sources')
      if (isFlowStep(urlStep) && urlStep !== 'sources' && canEnter(flow, urlStep)) {
        if (urlStep !== viewStep) enterStep(urlStep)
        return settle(urlStep)
      }
      const start: FlowStep = !last && !hasScript && !flow.planBusy ? 'sources' : viewStep
      navigate(`/p/${id}/${start}`, { replace: true })
      return settle(start)
    }
    if (viewStep !== last.view) {
      navigate(`/p/${id}/${viewStep}`, { replace: true })
      settle(viewStep)
    }
  }, [ready, id, urlStep, viewStep])

  const pressStep = (step: FlowStep) => {
    if (!canEnter(flow, step)) {
      if (atSources) navigate(`/p/${id}/plan`)
      return askPlan()
    }
    if (step !== shownStep) navigate(`/p/${id}/${step}`)
  }

  const writeScript = async () => {
    if (!evidence) return
    const chatId = await s.requestPlan()
    if (!chatId) return
    shownTurn.current = null
    setPane('chat')
    navigate(`/p/${id}/plan`)
  }

  const makeByAgent = async () => {
    if (!(await s.studioMake())) return
    shownTurn.current = null
    setPane('chat')
  }

  const nextKey = nextKeyOf(flow)
  const makes = nextKey === 'make0' || nextKey === 'stale'
  const pressNext = () => {
    if (nextKey === 'script') return void writeScript()
    if (nextKey === 'plan') return navigate(`/p/${id}/plan`)
    if (nextKey === 'list') return navigate('/')
    if (nextKey === 'exp') return navigate(`/p/${id}/export`)
    if (nextKey === 'stale' && remakeView.rows.length > 0) return setRemakeAsk(true)
    if (makes) void (brief?.kind === 'studio' && !split ? makeByAgent() : s.run('beats'))
    navigate(`/p/${id}/make`)
  }
  const remakeNow = () => {
    setRemakeAsk(false)
    setRemade({ count: remakeView.rows.length, all: remakeView.all, after: lastRun?.runId })
    void s.run('beats')
    navigate(`/p/${id}/make`)
  }
  useEffect(() => {
    if (remade && !remade.run && lastRun?.stage === 'beats' && lastRun.runId !== remade.after) setRemade({ ...remade, run: lastRun.runId })
  }, [lastRun?.runId])
  const remadeNote =
    remade?.run && lastRun?.runId === remade.run && lastRun.state === 'done' ? (
      <Notice icon="refresh" text={remade.all ? t('remake.doneAll') : t('remake.done', { count: remade.count })} />
    ) : null

  const press = async () => {
    if (blocked) return
    if (target === 'plan') {
      const chatId = await s.requestPlan()
      if (chatId) {
        shownTurn.current = null
        setPane('chat')
        if (sentences.length > 0) setPicked('script')
      }
      return
    }
    setPicked(target)
    void s.run(target)
  }

  const emptyAndRunning =
    viewStage?.state === 'running' &&
    ((view === 'research' && !research) ||
      (view === 'script' && sentences.length === 0) ||
      (view === 'beats' && beats.length === 0) ||
      (view === 'render' && !render))

  const connectionNotice = <ConnectionNotice connection={s.connection} onRetry={() => void s.reconnect()} />
  const notices = progressRun ? (
    <RunProgressPanel
      run={progressRun}
      connection={s.connection}
      progress={stages.find((stage) => stage.kind === progressRun.stage)?.progress}
      summary={stages.find((stage) => stage.kind === progressRun.stage)?.summary}
      stopping={s.stopping}
      starting={s.starting}
      onCancel={() => void s.cancelRun()}
      onRetry={() => {
        // A search the agent ran is redone by asking the agent again, not by a button run.
        if (progressRun.stage === 'research') return void press()
        setPicked(progressRun.stage)
        void s.run(progressRun.stage)
      }}
      onReconnect={() => void s.reconnect()}
    />
  ) : (
    connectionNotice
  )


  const holdsPanel = emptyAndRunning || (lastRun?.stage === view && lastRun.state !== 'done' && !s.artifacts[view])
  const beatsShown = view === 'beats' && !holdsPanel
  const exportShown = view === 'render'
  const remakeHeld = disconnected || s.starting || s.runningStage !== null
  const pending = pendingPictures(beats, assets)
  const pictureOffer = {
    count: pending.length,
    held: remakeHeld,
    onMake: () => void s.runBeatsAll('image'),
  }
  const formatOps: FormatOps = {
    scenes: remakableScenes(beats, assets),
    onFormat: s.setFormat,
    onRemake: (beatIds: string[]) => void s.runBeats(beatIds, 'image'),
    held: remakeHeld,
  }
  const trackOps = {
    selected: clipPick,
    onPick: (clip?: string) => {
      setPencil(null)
      setClipPick(clip)
    },
    formatOps,
    onAddTrack: s.addTrack,
    onMoveTrack: (trackId: string, index: number) => void s.moveTrack(trackId, index),
    onRemoveTrack: (trackId: string) => void s.removeTrack(trackId),
    onSetTrack: s.setTrack,
    playhead,
    onAddClip: (trackId: string, input: ClipInput) => void s.addClip(trackId, input),
    onClipKeys: (trackId: string, clipId: string, name: ClipValue, keys: ClipKey[]) => void s.setTrack(trackId, { clipId, keys: { [name]: keys } }),
    onHold: (id: string, holdSec: number | null) => void s.saveScene(id, { holdSec }),
    onEditClip: s.editClip,
    onDeleteClip: s.removeClip,
    sceneOps: {
      onMoveScene: (i: number, to: number) => s.moveScene(beats[i].id, to),
      onAddScene: (i: number, position: 'before' | 'after') =>
        void s
          .insertScene({
            narration: beats[i].narration,
            query: beats[i].asset.query,
            holdSec: beats[i].narration.trim() ? undefined : beats[i].holdSec ?? SILENT_ROW_SEC,
            ...(position === 'before' ? { atStart: true } : { afterBeatId: beats[i].id }),
          })
          .then((n) => n !== null && go({ type: 'scene', index: n, tab: 'voice' })),
      onRemoveScene: (i: number) => s.removeScene(beats[i].id),
    },

    onRemakeAll: (what: 'image' | 'audio') => void (what === 'audio' ? remakeVoices(null) : s.runBeatsAll('image')),
    remakeHeld,
  }
  useEffect(() => {
    if (!beatsShown && pencil) go(null)
  }, [beatsShown])
  const side = sidePaneOf({ pane, pencil: beatsShown && pencil !== null, exporting: exportShown })
  const [seenSide, setSeenSide] = useState(side)
  const [sideSwitched, setSideSwitched] = useState(false)
  if (seenSide !== side) {
    setSeenSide(side)
    setSideSwitched(seenSide !== null && side !== null)
  }
  const showSide = (next: 'chat' | 'history') => {
    if (pencil) go(null)
    if (next === 'chat') openChat()
    else setPane('history')
  }

  const panel = () => {
    if (holdsPanel) return null
    if (view === 'brief')
      return <BriefDoc projectId={id} brief={brief} events={s.events} narrow={narrow} onSave={(patch) => void s.saveBrief(patch)} formatOps={formatOps} />
    if (view === 'research') {
      const docView = bundle.view
      if (research?.evidence && docView?.evidence && !docView.stale) {
        const legacy = research.facts.length > 0 || research.sources.length > 0 || Boolean(research.plan)
        return (
          <>
            <EvidenceDoc projectId={id} view={docView} evidence={docView.evidence} onSources={() => navigate(`/p/${id}/sources`)} />
            {legacy ? <ResearchDoc research={research} onSave={(body) => s.saveResearch(body)} /> : null}
          </>
        )
      }
      return research ? <ResearchDoc research={research} onSave={(body) => s.saveResearch(body)} /> : <DocEmpty icon="book" text={t('planDocs.research.empty')} />
    }
    if (view === 'script' && sentences.length === 0)
      return <DocEmpty icon="script" text={agentAt ? t('planDocs.thinking.script') : t('planDocs.empty.script')} />
    if (view === 'script')
      return (
        <ScriptDoc
          referenceRows={results}
          matches={matches}
          onRewrite={script && !split ? (id, text, n) => s.rewriteSentence(id, text, script.version, n) : undefined}
          jump={jump?.version === script?.version ? jump : undefined}
          projectId={id}
          sentences={sentences}
          beats={beats}
          split={split}
          changed={changed}
          assets={assets}
          audio={audio}
          tall={brief?.kind !== 'studio'}
          narrow={narrow}
          onSaveScene={(beatId, change) => void onScriptScene(beatId, change)}
          onSaveSentence={(sentenceId, text) => void s.saveSentence(sentenceId, text)}
          voices={voices}
          voice={voiceNow}
          voiceName={voiceName}
          music={brief?.music}
          onVoice={onScriptVoice}
          onVoiceSettle={onScriptVoiceSettle}
          onSample={sampleVoice}
          onMusic={(mood) => void s.saveBrief({ music: { mood } })}
          onAddSilent={() => void s.insertScene({ narration: '', afterBeatId: beats[beats.length - 1]?.id, holdSec: SILENT_ROW_SEC })}
        />
      )
    if (view === 'beats' && beats.length === 0) return <DocEmpty icon="film" text={t('studio.empty')} />
    if (view === 'beats')
      return (
        <StudioMake
          projectId={id}
          beats={shownBeats}
          resolvedBeats={viewing !== null ? undefined : s.project?.video?.beats}
          assets={shownAssets}
          audio={shownAudio}
          format={brief?.format}
          voiceGainDb={brief?.voice?.gainDb}
          busyBeats={pictureBusy}
          voiceBusy={voiceBusy}
          compact={narrow}
          look={look}
          pen={pen}
          onPencil={go}
          voice={{ name: voiceName, speed: voiceNow.speed }}
          remake={voiceRemake}
          onChat={narrow ? () => setPane(pane === 'chat' ? null : 'chat') : undefined}
          {...historyButtons}
          flash={flashSeq}
          flashTargets={flashTargets}
          viewbar={viewbar}
          readOnly={viewing !== null}
          {...trackOps}
          onTools={setObjectTools}
        />
      )
    return null
  }

  const [planMode, setPlanMode] = useState<PlanMode>('ask')
  useEffect(() => setPlanMode('ask'), [id])
  const autoRun = lastAutoRun(s.events, s.chatBusy)
  const autoLive = !!autoRun?.live
  const wasLive = useRef(false)
  useEffect(() => {
    if (autoLive) setPlanMode('auto')
    else if (wasLive.current && autoRun?.stop) setPlanMode('ask')
    wasLive.current = autoLive
  }, [autoLive, autoRun?.stop])

  if (s.loading) {
    return (
      <div className="flex h-dvh items-center justify-center text-ink-3">
        <Spin><Icon name="spinner" size="lg" /></Spin>
      </div>
    )
  }

  if (!s.project) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-sp-4">
        <p className="text-14 text-ink-3">{t('studioRun.notFound')}</p>
        <Button icon="back" onClick={() => navigate('/')}>{t('works.list')}</Button>
      </div>
    )
  }

  const length = beats.length > 0 ? secondsTotal : (brief?.targetSec ?? 0)
  const lastChange = s.history?.changes.at(-1)
  const historyButtons = {
    undoBlocked: s.canUndo && !canUndo ? historyBlocked : undefined,
    redoBlocked: s.canRedo && !canRedo ? t('history.studioRedo') : undefined,
    onUndo: canUndo ? () => void s.undoChange() : undefined,
    onRedo: canRedo ? () => void s.redoChange() : undefined,
    undoTip: s.history?.undoLabel ? t('history.undoTip', { title: s.history.undoLabel }) : t('history.nothingToUndo'),
    redoTip: s.history?.redoLabel ? t('history.redoTip', { title: s.history.redoLabel }) : t('history.redo'),
  }
  const flashSeq = lastChange && lastChange.kind !== 'edit' ? lastChange.seq : 0
  const flashTargets = lastChange && lastChange.kind !== 'edit' ? (lastChange.targets ?? []) : []
  const viewed = viewing !== null ? s.history?.changes.find((change) => change.seq === viewing) : undefined
  const restoreTarget = askRestore !== null ? s.history?.changes.find((change) => change.seq === askRestore) : undefined
  const restoreLater = restoreTarget ? s.history?.changes.filter((change) => change.seq > restoreTarget.seq && change.kind === 'edit').length ?? 0 : 0
  const atOf = (at: string) => {
    const date = new Date(at)
    return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }).format(date)
  }
  const viewbar = viewed ? (
    <div className={`flex items-center rounded-lg bg-raised-2 py-sp-1 pr-sp-1 whitespace-nowrap shadow-pop ${narrow ? 'gap-sp-1 pl-sp-2 text-12' : 'gap-sp-2 pl-sp-3 text-13'}`}>
      <Icon name="history" size="sm" className="text-ink-3" />
      <b className="font-semi text-ink">{atOf(viewed.at)}</b>
      <span className="text-ink-3">{t('history.viewing')}</span>
      <Button icon="close" size="sm" tone="ghost" onClick={() => setViewing(null)}>{t('history.closeView')}</Button>
      <Button icon="history" size="sm" tone="primary" blocked={scope && !scope.restore(viewed.seq) ? historyBlocked : undefined} onClick={(e) => askRestoreAt(viewed.seq, e.currentTarget)}>{t('history.restoreHere')}</Button>
    </div>
  ) : undefined
  const title = brief?.title ?? s.project.title
  const shownTitle = bundle.view ? documentTitle(title, bundle.view.documents) : s.project.title.trim() || t('works.untitled')
  const head = (
    <WorkHead
      title={shownTitle}
      sub={length > 0 ? clockLabel(length) : undefined}
      kind={brief?.kind ?? 'short'}
      view={shownStep === 'make' ? { value: look, onChange: switchLook } : undefined}
      flow={flow}
      onBack={() => navigate('/')}
      onStep={pressStep}
      onNext={pressNext}
      nextHeld={(makes || nextKey === 'script') && (disconnected || s.starting)}
      nextOpen={remakeAsk}
      nextPop={(anchor) => (
        <RemakeList
          open={remakeAsk}
          anchor={anchor}
          plan={remakeView}
          held={disconnected || s.starting}
          onMake={remakeNow}
          onClose={() => setRemakeAsk(false)}
        />
      )}
      history={
        atSources
          ? undefined
          : narrow || onPlan
          ? { open: pane === 'history', onToggle: () => setPane(pane === 'history' ? null : 'history') }
          : { open: side === 'history', onToggle: () => (side === 'history' ? setPane(null) : showSide('history')) }
      }
      chat={
        onPlan || atSources
          ? undefined
          : {
              open: side === 'chat',
              disabled: exportShown,
              onToggle: () => (side === 'chat' ? setPane(null) : showSide('chat')),
            }
      }
    />
  )

  const choice: PictureChoice = {
    now: Object.fromEntries(
      Object.entries(assets?.items ?? {}).map(([bid, a]) => [
        bid,
        { file: a.status === 'ready' ? a.file : undefined, video: a.mediaType === 'video' },
      ]),
    ),
  }

  const changeMode = (mode: PlanMode) => {
    setPlanMode(mode)
    void s.planMode(mode)
  }
  const openDecided = (item: Decided['item']) => {
    if (item === 'refs') {
      if (onPlan) return setRefs(true)
      refsNext.current = true
      return openKind(planView ?? 'brief')
    }
    setRefs(false)
    openKind(item === 'research' ? item : item === 'script' || item === 'make' ? 'script' : 'brief')
  }
  const auto: PlanAuto = {
    onMode: changeMode,
    analyzingReferences: brief?.references?.some(r => !r.analysis?.continued && r.analysis?.status === 'reading'),
    empty: BRIEF_ASKS.filter((key) => !(brief?.[key] ?? '').trim()),
    onOpen: openDecided,
  }
  const sendChat = (text: string, attachments: AttachmentRef[], list: Mark[], pick?: ShownPick) => {
    if (autoLive) setPlanMode('ask')
    void s.send(text, attachments, list, pick, onPlan && planMode === 'auto' && !autoLive)
  }

  const chat = {
    references: onPlan && !autoLive && brief ? (
      <>
        <ReferenceResults rows={results} onJump={id => {
          if (!script) return
          setJump({ id, version: script.version })
          openDecided('script')
          if (narrow) setPane(null)
        }} />
        <ReferencePlan
          key={brief.referencePlan?.id ?? id}
          brief={brief}
          busy={s.referenceJobs}
          blocked={s.chatBusy}
          onDecide={(input) => {
            if (input.action !== 'skip') {
              setRefs(true)
              if (narrow) setPane(null)
            }
            void s.decideReferences(input)
          }}
          onContinue={async (partial) => {
            for (const ref of partial) if (!await s.analyzeReference(ref.id, 'continue')) return
            sendChat(t('references:continue'), [], [])
          }}
        />
      </>
    ) : null,
    projectId: id,
    chats: s.chats,
    chatId: s.chatId,
    events: s.events,
    running: s.chatBusy,
    startedAt: s.chatStartedAt,
    waiting: s.chatWaiting,
    blocked: false,
    lastUser: s.lastUser,
    onSelect: (cid: string) => void s.selectChat(cid),
    onNew: () => void s.newChat(),
    onSend: sendChat,
    onCancel: () => void s.cancel(),
    scenes: beats.map((b) => b.id),
    choice,
    offer: pictureOffer,
    seed: chatSeed,
    auto: onPlan ? { ...auto, mode: planMode } : auto,
    changes: s.history?.changes,
    historyScope: scope,
    onUndoChange: (seq?: number) => void s.undoChange(seq),
    onRedoChange: () => void s.redoChange(),
  }
  const historyPane = (place: 'side' | 'sheet' | 'inset') => (
    <HistoryPane
      place={place}
      open={pane === 'history'}
      onOpenChange={(open) => setPane(open ? 'history' : null)}
      changes={s.history?.changes ?? []}
      historyScope={scope}
      trimmed={s.history?.trimmed ?? false}
      viewing={viewing}
      onViewing={(seq) => {
        setViewing(seq)
        if (narrow && beatsShown && seq !== null) setPane(null)
      }}
      onUndo={(seq) => void s.undoChange(seq)}
      onAskRestore={askRestoreAt}
      onClose={() => setPane(null)}
    />
  )

  const fps = FPS
  const merged = beatsShown || exportShown ? mergePreviewBeats([...beats], assets, audio, s.project.video?.beats) : []
  const starts = previewStarts(merged)
  const editorScenes: EditorScene[] = merged.map((b, i) => {
    const a = assets?.items?.[b.id]
    return {
      id: b.id,
      holdSec: b.holdSec,
      showLength: true,
      from: (starts[i] ?? 0) / fps,
      to: (starts[i + 1] ?? starts[i] ?? 0) / fps,
      file: a?.status === 'ready' ? a.file : undefined,
      video: a?.mediaType === 'video',
      narration: b.narration,
      caption: b.caption,
      silent: b.kind === 'interstitial',
      query: b.asset.query,
      videoQuery: b.asset.ja || b.asset.query,
      voice: audio?.items[b.id]?.file,
      voiceId: b.voiceId,
      voiceGainDb: b.voiceGainDb,
      unverified: a?.unverified === true,
      refIds: b.asset.refIds,
    }
  })
  const trackEditor = beatsShown && (
    <TrackEditor
      key={look}
      onFirstSong={short ? s.saveFirstSong : undefined}
      projectId={id}
      format={brief?.format}
      pencil={pencil}
      place={narrow ? 'sheet' : 'side'}
      scenes={editorScenes}
      references={refChoices(id, brief?.references)}
      bands={short ? shortBands : bands}
      music={assets?.music ?? {}}
      tracks={tracks}
      voices={voices}
      voice={voiceNow}
      voDirty={voDirty}
      onOpen={go}
      onPicture={s.placePicture}
      onScene={async (beatId, change) => {
        const ok = await s.saveScene(beatId, change)
        if (ok && (change.narration !== undefined || change.voiceId !== undefined)) {
          markRemaking([beatId])
          void s.runBeats([beatId], 'audio')
        }
        return ok
      }}
      onSong={s.takeSong}
      onSongRemove={s.removeSong}
      briefMusic={brief?.music}
      onBands={(next) => s.saveCues(cuesFromBands(ids, relabel(ids, next)))}
      onTrack={s.setTrack}
      playhead={playhead}
      onPreviewObject={(trackId, clipId, object) => objectTools?.draft(trackId, clipId, null, object ?? undefined)}
      onAddClip={s.addClip}
      onRemoveClip={(trackId, clipId) => void s.removeClip(trackId, clipId)}
      onVoice={(patch) => {
        savingVoice.current = s.saveBrief(patch)
      }}
      onVoiceUndo={() => {
        if (!voFrom) return
        const back = voiceOf(voFrom.id)
        savingVoice.current = s.saveBrief({ ...(back ? { voiceId: back } : {}), speed: voFrom.speed })
      }}
      onSample={sampleVoice}
      onAsk={(text) => {
        go(null)
        setChatSeed({ text })
        openChat()
      }}
      onClose={() => go(null)}
    />
  )

  const startFailed = !!s.project.startError && !lastRun
  const errorLine = (s.error || (s.runError && view !== lastRun?.stage) || startFailed) && (
    <StatusLine
      error
      text={s.error ?? s.runError ?? s.project.startError ?? ''}
      onRetry={s.error ? () => s.setError(null) : startFailed && !s.runError ? () => void press() : undefined}
    />
  )
  const cancelLine = cancelledNote && view !== lastRun?.stage && (
    <StatusLine text={t('chat.cancelled')} onClose={() => setNoteClosed(cancelledNote.runId)} />
  )

  const coverFile = exportCoverFile(merged)
  const unverified = new Set(Object.values(assets?.items ?? {}).filter((x) => x.unverified).map((x) => x.file)).size
  const exportPanel = exportShown && (
    <ExportPanel
      projectId={id}
      title={shownTitle}
      seconds={render?.durationSec ?? secondsTotal}
      format={brief?.format}
      cover={coverFile}
      render={render}
      stale={viewStage?.state === 'stale'}
      unverified={unverified}
      run={lastRun?.stage === 'render' ? lastRun : undefined}
      starting={s.starting}
      stopping={s.stopping}
      held={disconnected || !!agentAt}
      empty={beats.length === 0}
      compact={narrow}
      onExport={(parts) => void s.run('render', parts)}
      onStop={() => void s.cancelRun()}
    />
  )

  const sheet = (
    <ChatPane
      place="sheet"
      {...chat}
      open={pane !== null}
      onOpenChange={(open) => setPane(open ? 'chat' : null)}
      swap={
        sheetFace === 'history'
          ? { key: 'history', icon: 'history', title: t('history.title'), closeLabel: t('history.close'), body: historyPane('inset') }
          : undefined
      }
    />
  )
  const sideBody =
    side === 'pencil' ? trackEditor
    : side === 'chat' ? <ChatPane place="side" {...chat} onClose={() => setPane(null)} />
    : side === 'history' ? historyPane('side')
    : side === 'export' ? exportPanel
    : null

  if (atSources) {
    const planned = flow.planReady || flow.planBusy
    return (
      <AppFrame head={head} scroll>
        <SourcesStep
          projectId={id}
          docs={bundle}
          narrow={narrow}
          writing={s.starting}
          writeError={s.error}
          planned={planned}
          onWrite={() => (planned ? navigate(`/p/${id}/plan`) : void writeScript())}
        />
      </AppFrame>
    )
  }

  if (onPlan) {
    const planTabs: PlanTab[] = (['brief', 'refs', 'research', 'script'] as const).filter((k) => k === 'refs' || planStep?.kinds.includes(k))
    const planTab: PlanTab = refs ? 'refs' : view === 'research' || view === 'script' ? view : 'brief'
    const pickTab = (tab: PlanTab) => {
      if (tab === 'refs') return setRefs(true)
      setRefs(false)
      openKind(tab)
    }
    const docs = (
      <PlanDocs tab={planTab} tabs={planTabs} onTab={pickTab} narrow={narrow} className={narrow ? 'flex-1' : 'w-doc flex-none'}>
        {errorLine}
        {cancelLine}
        
        {refs ? (
          <RefsDoc
            projectId={id}
            brief={brief}
            narrow={narrow}
            onAdd={s.addReference}
            busy={s.referenceJobs}
            errors={s.referenceErrors}
            onAnalyze={s.analyzeReference}
            onCorrect={s.correctReference}
            onPolicies={s.savePolicies}
            onEditPlan={() => {
              const plan = brief?.referencePlan
              if (plan?.status !== 'proposed') {
                void s.decideReferences({ action: 'propose', count: plan?.count, conditions: plan?.conditions, includeStats: plan?.includeStats })
              }
              if (narrow) setPane('chat')
            }}
            onRemove={(refId) => void s.removeReference(refId)}
            onTags={(refId, tags) => void s.setReferenceTags(refId, tags)}
            finding={s.events.some((e) => e.type === 'tool' && e.tool === 'refs_find' && e.status === 'running')}
          />
        ) : (
          notices
        )}
        {refs ? null : panel()}
      </PlanDocs>
    )
    return (
      <MarksContext.Provider value={marks}>
      <AppFrame head={head}>
        {narrow ? (
          <div className="relative flex min-h-0 flex-1 flex-col">
            {docs}
            {sheet}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 gap-sp-4 px-sp-4 pb-sp-4">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <ChatPane place="lead" {...chat} />
            </div>
            {docs}
          </div>
        )}
      </AppFrame>
      </MarksContext.Provider>
    )
  }

  return (
    <MarksContext.Provider value={marks}>
    <AppFrame head={head}>
      <div className={narrow ? 'relative flex min-h-0 flex-1 flex-col' : 'flex min-h-0 flex-1'}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {errorLine && <div className="flex-none px-sp-4 pt-sp-3">{errorLine}</div>}
          {cancelLine && <div className="flex-none px-sp-4 pt-sp-3">{cancelLine}</div>}

          {exportShown ? (
            <main className="flex min-h-0 flex-1 flex-col">
              <div className="flex-none px-sp-4 pt-sp-3 empty:hidden lg:px-sp-6">{connectionNotice}</div>
              {narrow ? exportPanel : beats.length > 0 ? (
                <StudioMake
                  projectId={id}
                  beats={shownBeats}
                  resolvedBeats={viewing !== null ? undefined : s.project?.video?.beats}
                  assets={shownAssets}
                  audio={shownAudio}
                  format={brief?.format}
                  voiceGainDb={brief?.voice?.gainDb}
                  busyBeats={pictureBusy}
                  voiceBusy={voiceBusy}
                  compact={false}
                  look={look}
                  pen={pen}
                  onPencil={go}
                  voice={{ name: voiceName, speed: voiceNow.speed }}
                  remake={voiceRemake}
                  {...historyButtons}
                  flash={flashSeq}
                  flashTargets={flashTargets}
                  viewbar={viewbar}
                  readOnly={viewing !== null}
                  {...trackOps}
                  onTools={setObjectTools}
                  exporting
                />
              ) : (
                <DocEmpty icon="film" text={t('studio.empty')} />
              )}
            </main>
          ) : beatsShown ? (
            <main className="flex min-h-0 flex-1 flex-col">
              <div className="flex-none px-sp-4 pt-sp-3 empty:hidden lg:px-sp-6">{progressRun?.state === 'done' ? connectionNotice : notices}{remadeNote}</div>
              {panel()}
            </main>
          ) : (
            <main className="relative min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto w-full max-w-ch-col px-sp-4 pt-sp-4 lg:pt-sp-6">
                {notices}
              </div>
            </main>
          )}

        </div>

        {narrow ? (
          <>

            {exportShown ? historyPane('sheet') : sheet}
            {trackEditor}
          </>
        ) : (
          <Presence show={side !== null} kind="slide" from="right" className="flex min-h-0 flex-none pr-sp-4 pb-sp-4">
            <Presence key={side ?? 'none'} show appear={sideSwitched} kind="slide" from="down" className="flex h-full min-h-0">
              {sideBody}
            </Presence>
          </Presence>
        )}
        <Dialog
          open={!!restoreTarget && (!scope || scope.restore(restoreTarget.seq))}
          onClose={() => setAskRestore(null)}
          anchor={restoreAnchor}
          icon="history"
          title={restoreTarget ? t('history.restoreTitle', { at: atOf(restoreTarget.at) }) : t('history.restoreHere')}
          actions={
            <>
              <Button icon="close" tone="ghost" onClick={() => setAskRestore(null)}>
                {t('history.cancel')}
              </Button>
              <Button
                icon="history"
                tone="primary"
                onClick={() => {
                  if (!restoreTarget) return
                  setAskRestore(null)
                  void s.restoreAt(restoreTarget.seq)
                }}
              >
                {t('history.restore')}
              </Button>
            </>
          }
        >
          <p className="text-12 leading-body text-ink-3">{t('history.restoreBody', { n: restoreLater })}</p>
        </Dialog>
      </div>
    </AppFrame>
    </MarksContext.Provider>
  )
}
