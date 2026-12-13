import i18next from 'i18next'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ArtifactKind,
  Artifacts,
  AttachmentRef,
  BriefBody,
  Chat,
  ChatEvent,
  Fact,
  Mark,
  MusicCue,
  ProjectStatus,
  RenderParts,
  RunStage,
  ShownPick,
  Source,
  StreamEvent,
  StudioProject,
} from '../types'
import { ARTIFACT_KINDS } from '../types'
import type { Clip, ClipKey, Format, PlanMode, Track } from '@shared/types'
import { cleanTags, referenceTags } from '@shared/references'
import { mergeMusic } from '@shared/style'
import { mergePreviewBeats } from './preview'
import { editorTimeline, relativeChange } from './tracks'
import type { ClipEdit } from './api'
import { tracksOf } from '@shared/tracks'
import { bandsFromCues, cuesFromBands, relabel, removeScene as removeBand, type Band } from '@shared/bands'
import type { BeatWay, BeatWork, ChangeResult, ClipInput, HistoryView, PatchResult, ReferenceInput, TrackChange, TrackInput } from './api'
import { ApiError, api, fetchArtifacts, viewOf } from './api'
import { applyClipChange } from './clip-lines'
import { keepSameArtifacts, keepSameVideo } from './keep-same'
import { newerStatus } from './progress'
import { applySceneChange, type SceneChange } from './script-rows'
import type { SourceItem } from './sources'
import { useToast } from '../ui/parts/Toast'

function editingRows(data: Artifacts = {}) {
  const assets = data.assets?.body
  return editorTimeline(assets, mergePreviewBeats(data.beats?.body.beats ?? [], assets, data.audio?.body)).tracks
}

type Cues = Record<string, MusicCue | null>

const POLL_MS = 2000
const RECONNECT_MS = 8000

function messageOf(e: unknown): string {
  return e instanceof ApiError ? e.message : i18next.t('api.failed')
}

function mergeEvents(prev: ChatEvent[], incoming: ChatEvent[]): ChatEvent[] {
  if (incoming.length === 0) return prev
  const byId = new Map(prev.map((e) => [e.id, e]))
  const order = prev.map((e) => e.id)
  for (const ev of incoming) {
    if (ev.type === 'user' && !ev.id.startsWith('local-')) {
      const i = order.findIndex((id) => {
        const e = byId.get(id)
        return e?.type === 'user' && e.id.startsWith('local-') && e.text === ev.text
      })
      if (i >= 0) {
        byId.delete(order[i])
        order.splice(i, 1)
      }
    }
    if (!byId.has(ev.id)) order.push(ev.id)
    byId.set(ev.id, ev)
  }
  return order.map((id) => byId.get(id)!).filter(Boolean)
}

export function useStudio(projectId: string, lookPick: 'short' | 'studio' | null) {
  const [project, setProject] = useState<StudioProject | null>(null)
  const [status, commitStatus] = useState<ProjectStatus | null>(null)
  const setStatus = useCallback((next: ProjectStatus) => commitStatus(previous => newerStatus(previous, next)), [])
  const [connection, setConnection] = useState<{ state: 'connecting' | 'live' | 'polling' | 'offline'; lastSeenAt: number | null }>({ state: 'connecting', lastSeenAt: null })
  const [starting, setStarting] = useState(false)
  const startingRef = useRef(false)
  const [artifacts, setArtifacts] = useState<Artifacts>({})
  const [chats, setChats] = useState<Chat[]>([])
  const [chatId, setChatId] = useState<string | null>(null)
  const [events, setEvents] = useState<ChatEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [pressedAt, setPressedAt] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [sentAt, setSentAt] = useState<string | null>(null)

  const chatIdRef = useRef<string | null>(null)
  chatIdRef.current = chatId

  const artifactsRef = useRef<Artifacts>(artifacts)
  artifactsRef.current = artifacts

  const reloadStatus = useCallback(async () => {
    try {
      setStatus(await api.status(projectId))
      setConnection(previous => ({ state: previous.state === 'live' ? 'live' : 'polling', lastSeenAt: Date.now() }))
    } catch {
      setConnection(previous => ({ ...previous, state: 'offline' }))
    }
  }, [projectId])

  const pendingKinds = useRef<Set<ArtifactKind>>(new Set())
  const kindTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const SAVE_MS = 600
  const unsaved = useRef<Set<ArtifactKind>>(new Set())
  const inflight = useRef<Map<ArtifactKind, number>>(new Map())
  const whileSending = useCallback(async <T,>(kinds: ArtifactKind[], send: () => Promise<T>): Promise<T> => {
    for (const k of kinds) inflight.current.set(k, (inflight.current.get(k) ?? 0) + 1)
    try {
      return await send()
    } finally {
      for (const k of kinds) inflight.current.set(k, (inflight.current.get(k) ?? 1) - 1)
    }
  }, [])
  const held = useCallback(
    (k: ArtifactKind) => unsaved.current.has(k) || (inflight.current.get(k) ?? 0) > 0,
    [],
  )
  const sceneSending = useRef<Promise<unknown>>(Promise.resolve())
  const savers = useRef<Map<ArtifactKind, { timer: ReturnType<typeof setTimeout>; send: () => Promise<void> }>>(
    new Map(),
  )

  const schedule = useCallback((kind: ArtifactKind, send: () => Promise<void>, ms = SAVE_MS) => {
    const pending = savers.current.get(kind)
    if (pending) clearTimeout(pending.timer)
    unsaved.current.add(kind)
    const timer = setTimeout(() => {
      savers.current.delete(kind)
      unsaved.current.delete(kind)
      void send()
    }, ms)
    savers.current.set(kind, { timer, send })
  }, [])

  const flushEdits = useCallback(async () => {
    const scenes = sceneSending.current
    const pending = [...savers.current.values()]
    savers.current.clear()
    unsaved.current.clear()
    for (const p of pending) clearTimeout(p.timer)
    await Promise.all([...pending.map((p) => p.send()), scenes])
  }, [])

  useEffect(() => () => void flushEdits(), [flushEdits])

  const reloadArtifacts = useCallback(
    (kinds: ArtifactKind[] = ARTIFACT_KINDS) => {
      for (const k of kinds) pendingKinds.current.add(k)
      if (kindTimer.current) return
      kindTimer.current = setTimeout(async () => {
        kindTimer.current = null
        const wanted = [...pendingKinds.current]
        pendingKinds.current.clear()
        try {
          const got = await fetchArtifacts(projectId, wanted, view => {
            setProject((previous) => {
              if (!previous) return previous
              const video = keepSameVideo(previous.video, view.video)
              return video === previous.video ? previous : { ...previous, video }
            })
          })
          for (const k of ARTIFACT_KINDS) if (held(k)) delete got[k]
          setArtifacts((prev) => keepSameArtifacts(prev, got))
        } catch {

        }
      }, 250)
    },
    [projectId, held],
  )

  const applyView = useCallback((result: PatchResult): boolean => {
    const view = viewOf(result)
    if (!view) return false
    if (view.artifacts) {
      const got = { ...view.artifacts }
      for (const k of ARTIFACT_KINDS) if (unsaved.current.has(k)) delete got[k]
      setArtifacts((prev) => keepSameArtifacts(prev, got))
    }
    if (view.status) setStatus(view.status)
    setProject((p) => (p ? { ...p, ...(view.title ? { title: view.title } : {}), video: keepSameVideo(p.video, view.video) } : p))
    return true
  }, [])

  const loadChat = useCallback(async (id: string) => {
    try {
      setEvents(await api.chatEvents(id))
    } catch (e) {
      setError(messageOf(e))
    }
  }, [])

  useEffect(() => {
    let stopped = false
    setLoading(true)
    void (async () => {
      try {
        const [p, list] = await Promise.all([
          api.getProject(projectId),
          api.chats(projectId).catch(() => [] as Chat[]),
        ])
        if (stopped) return
        setProject(p)
        setChats(list)
        if (p.status) setStatus(p.status)
        if (p.artifacts) setArtifacts(p.artifacts)
        setError(null)
      } catch (e) {
        if (!stopped) setError(messageOf(e))
      } finally {
        if (!stopped) setLoading(false)
      }
    })()
    void reloadStatus()
    reloadArtifacts()
    return () => {
      stopped = true
    }
  }, [projectId, reloadStatus, reloadArtifacts])

  useEffect(() => {
    let stopped = false
    let source: EventSource | null = null
    let poll: ReturnType<typeof setInterval> | null = null
    let retry: ReturnType<typeof setTimeout> | null = null
    let lastSeen = Date.now()
    const seen = (state: 'live' | 'polling') => { lastSeen = Date.now(); setConnection({ state, lastSeenAt: lastSeen }) }

    const stopPolling = () => {
      if (poll) clearInterval(poll)
      poll = null
    }

    const startPolling = () => {
      if (poll || stopped) return
      poll = setInterval(async () => {
        try {
          const [evs, st] = await Promise.all([
            chatId ? api.chatEvents(chatId) : Promise.resolve(null),
            api.status(projectId).catch(() => null),
          ])
          if (stopped) return
          if (evs) setEvents((prev) => mergeEvents(prev, evs))
          if (st) { setStatus(st); seen('polling') }
          else setConnection(previous => ({ ...previous, state: 'offline' }))
        } catch {
          if (!stopped) setConnection(previous => ({ ...previous, state: 'offline' }))
        }
      }, POLL_MS)
    }

    const handle = (raw: string) => {
      if (stopped) return
      seen('live')
      let data: StreamEvent
      try {
        data = JSON.parse(raw) as StreamEvent
      } catch {
        return
      }
      if (data.type === 'status') {
        setStatus(data.status)
        return
      }
      if (data.type === 'artifact') {
        reloadArtifacts([data.kind])
        return
      }
      setEvents((prev) => mergeEvents(prev, [data]))
    }

    const connect = () => {
      if (stopped) return
      const current = new EventSource(
        chatId ? `/api/chats/${chatId}/stream` : `/api/projects/${projectId}/events`,
      )
      source = current
      current.onopen = () => { if (source !== current || stopped) return; seen('live'); stopPolling(); void reloadStatus(); reloadArtifacts() }
      current.onmessage = (ev) => { if (source === current) handle(ev.data as string) }
      for (const name of ['user', 'assistant', 'tool', 'error', 'cancelled', 'status', 'artifact']) {
        current.addEventListener(name, (ev) => { if (source === current) handle((ev as MessageEvent<string>).data) })
      }
      current.addEventListener('ping', () => { if (source === current && !stopped) seen('live') })
      current.onerror = () => {
        if (source !== current || stopped) return
        source?.close()
        source = null
        setConnection(previous => ({ ...previous, state: 'offline' }))
        startPolling()
        if (!stopped) retry = setTimeout(connect, RECONNECT_MS)
      }
    }

    connect()
    const watchdog = setInterval(() => {
      if (source && Date.now() - lastSeen > 35_000) source.onerror?.(new Event('error'))
    }, 5000)
    return () => {
      stopped = true
      source?.close()
      stopPolling()
      if (retry) clearTimeout(retry)
      clearInterval(watchdog)
    }
  }, [chatId, projectId, reloadArtifacts, reloadStatus, setStatus])

  const runningStage = useMemo(
    () => status?.stages.find((s) => s.state === 'running') ?? null,
    [status],
  )

  const runInfo = status?.run
  const runStartedAt = runningStage
    ? (runInfo?.state === 'running' ? runInfo.startedAt : null) ?? pressedAt
    : null
  const runError = runInfo?.state === 'error' ? (runInfo.error ?? i18next.t('api.failed')) : null
  const cancelledRun = runInfo?.state === 'cancelled' ? runInfo : null

  useEffect(() => {
    if (!runningStage && pressedAt) setPressedAt(null)
    if (!runningStage && stopping) setStopping(false)
  }, [runningStage, pressedAt, stopping])

  const wasRunning = useRef(false)
  useEffect(() => {
    if (wasRunning.current && !runningStage) reloadArtifacts()
    wasRunning.current = !!runningStage
  }, [runningStage, reloadArtifacts])


  const run = useCallback(
    async (stage: RunStage, parts?: RenderParts) => {
      if (startingRef.current) return
      startingRef.current = true
      setStarting(true)
      setPressedAt(new Date().toISOString())
      try {
        await flushEdits()
        await api.run(projectId, stage, parts)
        setError(null)
        await reloadStatus()
      } catch (e) {
        setPressedAt(null)
        setError(messageOf(e))
      } finally {
        startingRef.current = false
        setStarting(false)
      }
    },
    [projectId, reloadStatus, flushEdits],
  )

  const askAgent = useCallback(
    async (start: (projectId: string) => Promise<{ chatId: string }>): Promise<string | null> => {
      if (startingRef.current) return null
      startingRef.current = true
      setStarting(true)
      try {
        await flushEdits()
        const { chatId: id } = await start(projectId)
        setError(null)
        setProject((p) => (p?.startError ? { ...p, startError: undefined } : p))
        const list = await api.chats(projectId).catch(() => null)
        if (list) setChats(list)
        if (id !== chatIdRef.current) {
          setChatId(id)
          setEvents([])
        }
        await loadChat(id)
        void reloadStatus()
        return id
      } catch (e) {
        setError(messageOf(e))
        return null
      } finally {
        startingRef.current = false
        setStarting(false)
      }
    },
    [projectId, flushEdits, loadChat, reloadStatus],
  )
  const requestPlan = useCallback(() => askAgent(api.plan), [askAgent])
  const studioMake = useCallback(() => askAgent(api.studioMake), [askAgent])

  const [pressedBeats, setPressedBeats] = useState<string[]>([])

  const beatsStage = status?.stages.find((s) => s.kind === 'beats') ?? null
  const beatsRunning = runningStage?.kind === 'beats'
  const busyBeats = useMemo(
    () =>
      beatsRunning && beatsStage?.targetBeatIds?.length
        ? beatsStage.targetBeatIds
        : pressedBeats,
    [beatsRunning, beatsStage, pressedBeats],
  )
  const wasBeatsRunning = useRef(false)
  useEffect(() => {
    if (wasBeatsRunning.current && !beatsRunning) setPressedBeats([])
    wasBeatsRunning.current = beatsRunning
  }, [beatsRunning])

  useEffect(() => {
    if (pressedBeats.length === 0 || beatsRunning) return
    const t = setTimeout(() => setPressedBeats([]), 5000)
    return () => clearTimeout(t)
  }, [pressedBeats, beatsRunning])

  const runBeats = useCallback(
    async (beatIds: string[], what: BeatWork, way?: BeatWay) => {
      if (beatIds.length === 0) return
      setPressedBeats((prev) => [...new Set([...prev, ...beatIds])])
      setPressedAt(new Date().toISOString())
      try {
        await flushEdits()
        await api.runBeats(projectId, { beatIds, what, way })
        setError(null)
        void reloadStatus()
      } catch (e) {
        setPressedBeats((prev) => prev.filter((id) => !beatIds.includes(id)))
        setPressedAt(null)
        setError(messageOf(e))
      }
    },
    [projectId, reloadStatus, flushEdits],
  )

  const runBeatsAll = useCallback(
    async (what: BeatWork) => {
      const ids = (artifactsRef.current.beats?.body.beats ?? [])
        .filter((b) => b.kind === 'main')
        .map((b) => b.id)
      if (ids.length === 0) return
      setPressedBeats(ids)
      setPressedAt(new Date().toISOString())
      try {
        await flushEdits()
        await api.runBeats(projectId, { all: true, what })
        setError(null)
        void reloadStatus()
      } catch (e) {
        setPressedBeats([])
        setPressedAt(null)
        setError(messageOf(e))
      }
    },
    [projectId, reloadStatus, flushEdits],
  )

  const cancelRun = useCallback(async () => {
    setStopping(true)
    try {
      await api.cancelRun(projectId)
      void reloadStatus()
    } catch (e) {
      setStopping(false)
      setError(messageOf(e))
    }
  }, [projectId, reloadStatus])

  const selectChat = useCallback(
    async (id: string) => {
      if (id === chatIdRef.current) return
      setChatId(id)
      setEvents([])
      setSentAt(null)
      await loadChat(id)
    },
    [loadChat],
  )

  const newChat = useCallback(async () => {
    try {
      const chat = await api.createChat(projectId)
      setChats((prev) => [chat, ...prev.filter((c) => c.id !== chat.id)])
      setChatId(chat.id)
      setEvents([])
      setSentAt(null)
      setError(null)
      return chat
    } catch (e) {
      setError(messageOf(e))
      return null
    }
  }, [projectId])

  const openLatestChat = useCallback(async () => {
    if (chatIdRef.current) return
    try {
      const list = await api.chats(projectId)
      setChats(list)
      if (list[0]) {
        setChatId(list[0].id)
        await loadChat(list[0].id)
        return
      }
    } catch {

    }
    await newChat()
  }, [projectId, loadChat, newChat])

  const shortView = (lookPick ?? artifacts.brief?.body.kind ?? 'short') === 'short'

  const send = useCallback(async (text: string, attachments: AttachmentRef[] = [], marks: Mark[] = [], pick?: ShownPick, auto?: boolean) => {
    const id = chatIdRef.current
    const body = text.trim()
    if (!id || (!body && attachments.length === 0 && marks.length === 0 && !pick)) return false
    const at = new Date().toISOString()
    const local: ChatEvent = {
      type: 'user',
      id: `local-${Date.now()}`,
      at,
      text: body,
      ...(attachments.length ? { attachments } : {}),
      ...(marks.length ? { marks } : {}),
      ...(pick ? { pick } : {}),
      ...(auto ? { auto: true as const } : {}),
    }
    setEvents((prev) => mergeEvents(prev, [local]))
    setSentAt(at)
    try {
      await api.send(id, body, attachments.map((a) => a.id), marks, pick, auto, shortView)
      setChats((prev) =>
        prev.map((c) => (c.id === id ? { ...c, updatedAt: new Date().toISOString() } : c)),
      )
      setError(null)
      return true
    } catch (e) {
      setSentAt(null)
      setError(messageOf(e))
      return false
    }
  }, [shortView])

  const planMode = useCallback(async (mode: PlanMode) => {
    try {
      const result = await api.planMode(projectId, mode, chatIdRef.current ?? undefined)
      setError(null)
      if (result.chatId && result.chatId !== chatIdRef.current) {
        const list = await api.chats(projectId).catch(() => null)
        if (list) setChats(list)
        setChatId(result.chatId)
        setEvents([])
      }
      if (result.chatId) await loadChat(result.chatId)
      void reloadStatus()
    } catch (e) {
      setError(messageOf(e))
    }
  }, [projectId, loadChat, reloadStatus])

  const cancel = useCallback(async () => {
    const id = chatIdRef.current
    if (!id) return
    try {
      await api.cancel(id)
    } catch (e) {
      setError(messageOf(e))
    }
  }, [])

  const saveCues = useCallback(
    (cues: Cues) => {
      if (shortView) return
      setArtifacts((prev) =>
        prev.assets ? { ...prev, assets: { ...prev.assets, body: { ...prev.assets.body, bgm: cues } } } : prev,
      )
      schedule(
        'assets',
        async () => {
          try {
            const latest = artifactsRef.current.assets?.body.bgm ?? {}
            const scenes = sceneSending.current
            const res = await whileSending(['assets'], async () => {
              await scenes
              return api.putCues(projectId, latest as Cues)
            })
            if (!applyView(res)) reloadArtifacts(['assets', 'render'])
            void reloadStatus()
          } catch (e) {
            setError(messageOf(e))
          }
        },
        250,
      )
    },
    [projectId, reloadArtifacts, reloadStatus, schedule, applyView, whileSending, shortView],
  )

  const settle = useCallback(
    (res: PatchResult) => {
      if (!applyView(res)) reloadArtifacts(['assets', 'render'])
      void reloadStatus()
    },
    [applyView, reloadArtifacts, reloadStatus],
  )

  const shortNow = useRef(shortView)
  shortNow.current = shortView
  const [history, setHistory] = useState<HistoryView | null>(null)
  const toast = useToast()
  const reloadHistory = useCallback(async () => {
    try {
      setHistory(await api.history(projectId))
    } catch {

    }
  }, [projectId])
  useEffect(() => {
    void reloadHistory()
  }, [reloadHistory, savedAt, events, artifacts])

  const redoChange = useCallback(async () => {
    try {
      await flushEdits()
      const res = await api.redoChange(projectId, shortNow.current)
      reloadArtifacts()
      void reloadStatus()
      await reloadHistory()
      toast({ icon: 'redo', text: res.summary })
    } catch (e) {
      setError(messageOf(e))
    }
  }, [projectId, flushEdits, reloadArtifacts, reloadStatus, reloadHistory, toast])

  const finishHistory = useCallback(
    async (res: ChangeResult, icon: 'undo' | 'history') => {
      reloadArtifacts()
      void reloadStatus()
      await reloadHistory()
      const kept = res.kept?.length ? i18next.t('history.keptNote', { names: res.kept.join('・') }) : ''
      toast({ icon, text: `${res.summary}${kept}`, action: { label: i18next.t('history.redo'), onClick: () => void redoChange() } })
    },
    [reloadArtifacts, reloadStatus, reloadHistory, toast, redoChange],
  )

  const undoChange = useCallback(
    async (seq?: number) => {
      try {
        await flushEdits()
        await finishHistory(await api.undoChange(projectId, seq, shortNow.current), 'undo')
      } catch (e) {
        setError(messageOf(e))
      }
    },
    [projectId, flushEdits, finishHistory],
  )

  const restoreAt = useCallback(
    async (seq: number) => {
      try {
        await flushEdits()
        await finishHistory(await api.restoreAt(projectId, seq, shortNow.current), 'history')
      } catch (e) {
        setError(messageOf(e))
      }
    },
    [projectId, flushEdits, finishHistory],
  )


  const placePicture = useCallback(
    async (beatId: string, item: SourceItem): Promise<boolean> => {
      try {
        await flushEdits()
        const ref = item.ref
        if (ref.type === 'candidate') settle(await api.useCandidate(projectId, beatId, ref.candidate.id))
        else if (ref.type === 'clip') settle(await api.useClip(projectId, beatId, ref.clip.id))
        else if (ref.type === 'attachment') settle(await api.useAttachment(projectId, beatId, ref.attachment.id))
        else return false
        setSavedAt(Date.now())
        setError(null)
        return true
      } catch (e) {
        setError(messageOf(e))
        return false
      }
    },
    [projectId, flushEdits, settle],
  )

  const takeSong = useCallback(
    async (item: SourceItem): Promise<string | null> => {
      const ref = item.ref
      try {
        if (ref.type === 'track') return ref.track.id
        await flushEdits()
        const from = ref.type === 'candidate' ? { candidateId: ref.candidate.id } : ref.type === 'attachment' ? { attachmentId: ref.attachment.id } : null
        if (!from) return null
        const { track, view } = await api.importMusic(projectId, from, 0)
        settle(view)
        setError(null)
        return track.id
      } catch (e) {
        setError(messageOf(e))
        return null
      }
    },
    [projectId, flushEdits, settle],
  )

  const settleSong = useCallback(
    async (change: () => Promise<PatchResult>): Promise<boolean> => {
      try {
        await flushEdits()
        settle(await change())
        setError(null)
        return true
      } catch (e) {
        setError(messageOf(e))
        return false
      }
    },
    [flushEdits, settle],
  )
  const removeSong = useCallback((trackId: string) => settleSong(() => api.deleteMusic(projectId, trackId)), [projectId, settleSong])

  const saveResearch = useCallback(
    (body: { facts: Fact[]; sources: Source[]; plan?: string }) => {
      const cur = artifactsRef.current.research?.body
      const grew =
        body.facts.length !== (cur?.facts.length ?? 0) ||
        body.sources.length !== (cur?.sources.length ?? 0)
      setArtifacts((prev) =>
        prev.research
          ? { ...prev, research: { ...prev.research, body: { ...prev.research.body, ...body } } }
          : prev,
      )
      schedule('research', async () => {
        try {
          const res = await api.patchResearch(projectId, body)
          setSavedAt(Date.now())
          if (!applyView(res)) {
            reloadArtifacts(['research', 'script', 'beats', 'assets', 'audio', 'render'])
          }
          void reloadStatus()
        } catch (e) {
          setError(messageOf(e))
        }
      }, grew ? 0 : undefined)
    },
    [projectId, reloadArtifacts, reloadStatus, schedule, applyView],
  )

  const saveBrief = useCallback(
    async (patch: Record<string, unknown>) => {
      const shown = Object.fromEntries(Object.entries(patch).filter(([key]) => key !== 'attachments' && key !== 'voiceId' && key !== 'speed' && key !== 'gainDb' && key !== 'music'))
      const music = patch.music && typeof patch.music === 'object' ? (patch.music as Record<string, unknown>) : null
      const voice = {
        ...(typeof patch.voiceId === 'string' ? { voiceId: patch.voiceId } : {}),
        ...(typeof patch.speed === 'number' ? { speed: patch.speed } : {}),
        ...(typeof patch.gainDb === 'number' ? { gainDb: patch.gainDb } : {}),
      }
      setArtifacts((prev) =>
        prev.brief
          ? {
              ...prev,
              brief: {
                ...prev.brief,
                body: {
                  ...prev.brief.body,
                  ...shown,
                  ...(music ? { music: mergeMusic(prev.brief.body.music, music) } : {}),
                  ...(Object.keys(voice).length > 0 ? { voice: { ...prev.brief.body.voice, ...voice } } : {}),
                },
              },
            }
          : prev,
      )
      if (typeof patch.title === 'string') {
        const title = patch.title
        setProject((p) => (p ? { ...p, title } : p))
      }
      try {
        await api.patchBrief(projectId, patch)
        setSavedAt(Date.now())
        reloadArtifacts(['brief', 'research', 'script', 'beats', 'assets', 'audio', 'render'])
        void reloadStatus()
      } catch (e) {
        setError(messageOf(e))
      }
    },
    [projectId, reloadArtifacts, reloadStatus],
  )

  const setFormat = useCallback(
    async (format: Format): Promise<boolean> => {
      setArtifacts((prev) => (prev.brief ? { ...prev, brief: { ...prev.brief, body: { ...prev.brief.body, format } } } : prev))
      try {
        const res = await api.setFormat(projectId, format)
        setSavedAt(Date.now())
        if (!applyView(res)) reloadArtifacts(['brief', 'assets', 'render'])
        return true
      } catch (e) {
        setError(messageOf(e))
        reloadArtifacts(['brief', 'assets', 'render'])
        return false
      }
    },
    [projectId, applyView, reloadArtifacts],
  )

  const shapeBrief = useCallback((change: (body: BriefBody) => BriefBody) => {
    setArtifacts((prev) => (prev.brief ? { ...prev, brief: { ...prev.brief, body: change(prev.brief.body) } } : prev))
  }, [])

  const editReferences = useCallback(
    async (send: () => Promise<PatchResult>): Promise<boolean> => {
      try {
        const res = await send()
        setSavedAt(Date.now())
        if (!applyView(res)) reloadArtifacts(['brief'])
        return true
      } catch (e) {
        setError(messageOf(e))
        reloadArtifacts(['brief'])
        return false
      }
    },
    [applyView, reloadArtifacts],
  )

  const jobs = useRef(new Set<string>())
  const [referenceJobs, setReferenceJobs] = useState(new Set<string>())
  const [referenceErrors, setReferenceErrors] = useState(new Set<string>())
  const referenceJob = async (key: string, send: () => Promise<unknown>) => {
    if (jobs.current.has(key)) return false
    jobs.current.add(key)
    setReferenceJobs(new Set(jobs.current))
    setReferenceErrors(previous => {
      if (!previous.has(key)) return previous
      const next = new Set(previous)
      next.delete(key)
      return next
    })
    try {
      await send()
      return true
    } catch (e) {
      if (key === 'plan' || key.startsWith('add:')) setError(messageOf(e))
      else setReferenceErrors(previous => new Set(previous).add(key))
      return false
    } finally {
      jobs.current.delete(key)
      setReferenceJobs(new Set(jobs.current))
      reloadArtifacts(['brief'])
    }
  }
  const decideReferences = (input: Parameters<typeof api.decideReferences>[1]) =>
    referenceJob('plan', () => api.decideReferences(projectId, input))
  const analyzeReference = (id: string, action: 'read' | 'retry' | 'continue') =>
    referenceJob(id, () => api.analyzeReference(projectId, id, action))
  const addReference = (input: ReferenceInput) =>
    referenceJob('add:' + (input.url ?? input.attachmentId ?? input.clipId), async () => {
      const res = await api.addReference(projectId, input)
      applyView(res)
      setSavedAt(Date.now())
      const ref = viewOf(res)?.artifacts?.brief?.body.references?.find((r) =>
        input.url ? r.url === input.url : input.attachmentId && r.file === 'attachments/' + input.attachmentId,
      )
      if (ref && !ref.analysis && ref.kind !== 'image' && (ref.site === 'youtube' || input.attachmentId)) {
        void analyzeReference(ref.id, 'read')
      }
    })

  const removeReference = useCallback(
    (refId: string) => {
      shapeBrief((b) => ({ ...b, references: b.references?.filter((r) => r.id !== refId) }))
      return editReferences(() => api.removeReference(projectId, refId))
    },
    [projectId, editReferences, shapeBrief],
  )

  const setReferenceTags = useCallback(
    (refId: string, tags: string[]) => {
      shapeBrief((b) => ({
        ...b,
        references: b.references?.map((r) => {
          if (r.id !== refId) return r
          const had = referenceTags(r)
          const { tag: _legacy, ...rest } = r
          const next = cleanTags(tags.map((name) => had.find((x) => x.name.toLowerCase() === name.toLowerCase()) ?? { name, by: 'user' as const }))
          return { ...rest, tags: next }
        }),
      }))
      return editReferences(() => api.setReferenceTags(projectId, refId, tags))
    },
    [projectId, editReferences, shapeBrief],
  )

  const shapeTracks = useCallback((change: (tracks: Track[]) => Track[]) => {
    if (shortView) return
    setArtifacts((prev) =>
      prev.assets ? { ...prev, assets: { ...prev.assets, body: { ...prev.assets.body, tracks: change(tracksOf(prev.assets.body)) } } } : prev,
    )
  }, [shortView])

  const editTracks = useCallback(
    async (send: () => Promise<PatchResult>): Promise<Track[] | null> => {
      if (shortView) return null
      try {
        await flushEdits()
        const res = await send()
        setSavedAt(Date.now())
        const view = viewOf(res)
        if (!applyView(res)) reloadArtifacts(['assets', 'render'])
        void reloadStatus()
        return view ? editingRows(view.artifacts) : []
      } catch (e) {
        setError(messageOf(e))
        reloadArtifacts(['assets'])
        return null
      }
    },
    [flushEdits, applyView, reloadArtifacts, reloadStatus, shortView],
  )

  const addTrack = useCallback(
    async (input: TrackInput): Promise<string | null> => {
      const index = input.index ?? 0
      const tracks = await editTracks(() => api.addTrack(projectId, { ...input, index }))
      return tracks?.[index]?.id ?? null
    },
    [projectId, editTracks],
  )

  const moveTrack = useCallback(
    (trackId: string, index: number) => {
      shapeTracks((list) => {
        const moved = list.find((t) => t.id === trackId)
        if (!moved) return list
        const next = list.filter((t) => t.id !== trackId)
        next.splice(Math.max(0, Math.min(next.length, index)), 0, moved)
        return next
      })
      return editTracks(() => api.moveTrack(projectId, trackId, index))
    },
    [projectId, editTracks, shapeTracks],
  )

  const removeTrack = useCallback(
    (trackId: string) => {
      shapeTracks((list) => list.filter((t) => t.id !== trackId))
      return editTracks(() => api.removeTrack(projectId, trackId))
    },
    [projectId, editTracks, shapeTracks],
  )

  const shapeClip = useCallback(
    (trackId: string, clipId: string, change: (clip: Clip) => Clip) => {
      shapeTracks((list) =>
        list.map((t) => (t.id === trackId ? { ...t, clips: t.clips?.map((c) => (c.id === clipId ? change(c) : c)) } : t)),
      )
    },
    [shapeTracks],
  )

  const setTrack = useCallback(
    async (trackId: string, change: TrackChange): Promise<boolean> => {
      const { name, clipId, ...clipChange } = change
      const track = editingRows(artifactsRef.current).find((t) => t.id === trackId)
      const clip = clipId ? track?.clips?.find((c) => c.id === clipId) : track?.clips?.[0]
      const hasClipChange = Object.keys(clipChange).length > 0
      if (hasClipChange && !clip) return false
      if (name !== undefined && (await editTracks(() => api.setTrack(projectId, trackId, { name }))) === null) return false
      if (!hasClipChange || !clip) return true
      shapeClip(trackId, clip.id, (c) => applyClipChange(c, clipChange))
      return (await editTracks(() => api.setClip(projectId, trackId, clip.id, relativeChange(clip, clipChange)))) !== null
    },
    [projectId, editTracks, shapeClip],
  )

  const addClip = useCallback(
    async (trackId: string, input: ClipInput): Promise<string | null> => {
      const before = new Set(editingRows(artifactsRef.current).find((t) => t.id === trackId)?.clips?.map((c) => c.id))
      const tracks = await editTracks(() => api.addClip(projectId, trackId, input))
      const added = tracks?.find((t) => t.id === trackId)?.clips?.find((c) => !before.has(c.id))
      return added?.id ?? null
    },
    [projectId, editTracks],
  )

  const editClip = useCallback(async (trackId: string, clipId: string, edit: ClipEdit) => {
    const rows = editingRows(artifactsRef.current)
    const clip = rows.find(r => r.id === trackId)?.clips.find(c => c.id === clipId)
    if (!clip) return
    const ids = new Set(rows.flatMap(r => r.clips.map(c => c.id)))
    const saved = await editTracks(() => api.editClip(projectId, trackId, clipId, clip.scene, edit))
    for (const row of saved ?? []) {
      const target = row.clips?.find(c => edit.action === 'duplicate' || edit.action === 'split' ? !ids.has(c.id) : c.id === clipId)
      if (target) return { id: row.id, clip: target.id }
    }
  }, [projectId, editTracks])

  const removeClip = useCallback(
    (trackId: string, clipId: string) => {
      const scene = editingRows(artifactsRef.current).find(r => r.id === trackId)?.clips.find(c => c.id === clipId)?.scene
      shapeTracks((list) => list.map((t) => (t.id === trackId ? { ...t, clips: t.clips?.filter((c) => c.id !== clipId) } : t)))
      return editTracks(() => api.removeClip(projectId, trackId, clipId, scene))
    },
    [projectId, editTracks, shapeTracks],
  )

  const moveClip = useCallback(
    (trackId: string, clipId: string, fromSec: number) => {
      shapeClip(trackId, clipId, (c) => {
        const length = c.toSec !== undefined ? c.toSec - c.fromSec : undefined
        return { ...c, fromSec, ...(length !== undefined ? { toSec: fromSec + length } : {}) }
      })
      return editTracks(() => api.moveClip(projectId, trackId, clipId, { fromSec }))
    },
    [projectId, editTracks, shapeClip],
  )


  const shapeScenes = useCallback((order: (ids: string[]) => string[], move: (bands: Band[]) => Band[]) => {
    setArtifacts((prev) => {
      if (!prev.beats) return prev
      const list = prev.beats.body.beats
      const before = list.map((b) => b.id)
      const after = order(before)
      const byId = new Map(list.map((b) => [b.id, b]))
      const beats = { ...prev.beats, body: { beats: after.flatMap((id) => byId.get(id) ?? []) } }
      if (!prev.assets) return { ...prev, beats }
      const bgm = cuesFromBands(after, relabel(after, move(bandsFromCues(before, prev.assets.body.bgm))))
      return { ...prev, beats, assets: { ...prev.assets, body: { ...prev.assets.body, bgm } } }
    })
  }, [])

  const sendScenes = useCallback(
    (send: () => Promise<PatchResult>, before?: Promise<unknown>): Promise<string[] | null> => {
      const sending = whileSending(['beats', 'assets'], async () => {
        await before
        return send()
      })
      sceneSending.current = sending.catch(() => undefined)
      return sending.then(
        (res) => {
          setSavedAt(Date.now())
          const view = viewOf(res)
          if (!applyView(res)) reloadArtifacts(['beats', 'assets', 'audio', 'render'])
          void reloadStatus()
          return view?.artifacts?.beats?.body.beats.map((b) => b.id) ?? []
        },
        (e: unknown) => {
          setError(messageOf(e))
          reloadArtifacts(['beats', 'assets', 'audio', 'render'])
          return null
        },
      )
    },
    [whileSending, applyView, reloadArtifacts, reloadStatus],
  )

  const insertScene = useCallback(
    async (input: Parameters<typeof api.insertBeat>[1]): Promise<number | null> => {
      const before = new Set((artifactsRef.current.beats?.body.beats ?? []).map((b) => b.id))
      const ids = await sendScenes(() => api.insertBeat(projectId, input), flushEdits())
      const index = ids?.findIndex((id) => !before.has(id)) ?? -1
      return index >= 0 ? index : null
    },
    [projectId, sendScenes, flushEdits],
  )

  const moveScene = useCallback(
    (beatId: string, index: number) => {
      const list = (artifactsRef.current.beats?.body.beats ?? []).map((b) => b.id)
      if (!list.includes(beatId)) return
      const next = list.filter((id) => id !== beatId)
      next.splice(Math.max(0, Math.min(next.length, index)), 0, beatId)
      if (next.every((id, i) => id === list[i])) return
      const flushed = flushEdits()
      shapeScenes(() => next, (bands) => bands)
      void sendScenes(() => api.reorderBeats(projectId, next), flushed)
    },
    [projectId, flushEdits, shapeScenes, sendScenes],
  )

  const removeScene = useCallback(
    (beatId: string) => {
      const list = artifactsRef.current.beats?.body.beats ?? []
      const index = list.findIndex((b) => b.id === beatId)
      if (index < 0 || list.length < 2) return
      const flushed = flushEdits()
      shapeScenes((ids) => ids.filter((id) => id !== beatId), (bands) => removeBand(bands, index))
      void sendScenes(() => api.removeBeat(projectId, beatId), flushed)
    },
    [projectId, flushEdits, shapeScenes, sendScenes],
  )

  const saveScene = useCallback(
    async (beatId: string, change: SceneChange & { keys?: { w?: ClipKey[] } }): Promise<boolean> => {
      setArtifacts((prev) =>
        prev.beats
          ? {
              ...prev,
              beats: {
                ...prev.beats,
                body: { beats: prev.beats.body.beats.map((b) => (b.id === beatId ? applySceneChange(b, change) : b)) },
              },
            }
          : prev,
      )
      try {
        await flushEdits()
        const res = await api.patchBeat(projectId, beatId, change)
        setSavedAt(Date.now())
        if (!applyView(res)) reloadArtifacts(['beats', 'assets', 'audio', 'render'])
        void reloadStatus()
        return true
      } catch (e) {
        setError(messageOf(e))
        return false
      }
    },
    [projectId, flushEdits, applyView, reloadArtifacts, reloadStatus],
  )

  const rewriteSentence = useCallback(async (id: string, text: string, version: number, n: number) => {
    try {
      await flushEdits()
      const res = await api.rewriteSentence(projectId, id, text, version, shortNow.current)
      if (!applyView(res)) reloadArtifacts(['script'])
      setSavedAt(Date.now())
      void reloadStatus()
      toast({ icon: 'check', text: i18next.t('references:rewrote', { n }) })
    } catch (e) {
      setError(messageOf(e))
      reloadArtifacts(['script', 'beats'])
    }
  }, [projectId, flushEdits, applyView, reloadArtifacts, reloadStatus, toast])

  const saveSentence = useCallback(
    async (sentenceId: string, text: string) => {
      setArtifacts((prev) =>
        prev.script
          ? {
              ...prev,
              script: {
                ...prev.script,
                body: { ...prev.script.body, sentences: prev.script.body.sentences.map((s) => (s.id === sentenceId ? { ...s, text, rewritten: undefined } : s)) },
              },
            }
          : prev,
      )
      try {
        await flushEdits()
        const res = await api.patchSentence(projectId, sentenceId, text)
        setSavedAt(Date.now())
        if (!applyView(res)) reloadArtifacts(['script', 'beats', 'assets', 'audio', 'render'])
        void reloadStatus()
      } catch (e) {
        setError(messageOf(e))
      }
    },
    [projectId, flushEdits, applyView, reloadArtifacts, reloadStatus],
  )

  const lastUser = useMemo((): { text: string; attachments: AttachmentRef[]; marks: Mark[]; pick?: ShownPick } => {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const e = events[i]
      if (e.type === 'user' && !e.quiet) return { text: e.text, attachments: e.attachments ?? [], marks: e.marks ?? [], ...(e.pick ? { pick: e.pick } : {}) }
    }
    return { text: '', attachments: [], marks: [] }
  }, [events])

  const SEND_GRACE_MS = 30_000
  useEffect(() => {
    if (!sentAt) return
    const answered = events.some(
      (e) =>
        e.at >= sentAt &&
        (e.type === 'error' || e.type === 'cancelled' || (e.type === 'assistant' && e.final)),
    )
    if (answered || (!!chatId && status?.agent?.chatId === chatId)) {
      setSentAt(null)
      return
    }
    const timer = setTimeout(() => setSentAt(null), SEND_GRACE_MS)
    return () => clearTimeout(timer)
  }, [sentAt, events, chatId, status?.agent?.chatId])

  const chatBusy = useMemo(
    () =>
      !!sentAt ||
      events.some((e) => e.type === 'tool' && e.status === 'running') ||
      (!!chatId && status?.agent?.chatId === chatId),
    [sentAt, events, chatId, status?.agent?.chatId],
  )

  const chatStartedAt = useMemo(
    () =>
      (chatId && status?.agent?.chatId === chatId ? status.agent.startedAt : null) ?? sentAt,
    [chatId, status?.agent, sentAt],
  )

  const chatWaiting = !!chatId && status?.agent?.chatId === chatId && !!status.agent.waiting

  return {
    project,
    status,
    artifacts,
    chats,
    chatId,
    history,
    reloadHistory,
    undoChange,
    redoChange,
    restoreAt,
    canUndo: history?.canUndo ?? false,
    canRedo: history?.canRedo ?? false,
    events,
    loading,
    error,
    savedAt,
    runningStage,
    runStartedAt,
    runError,
    cancelledRun,
    stopping,
    starting,
    connection,
    reconnect: reloadStatus,
    chatBusy,
    chatStartedAt,
    chatWaiting,
    lastUser,
    busyBeats,
    setError,
    run,
    requestPlan,
    studioMake,
    runBeats,
    runBeatsAll,
    cancelRun,
    selectChat,
    newChat,
    openLatestChat,
    send,
    planMode,
    cancel,
    saveCues,
    saveFirstSong: async (clipId: string, trackId?: string, gainDb?: number) => {
      try {
        await flushEdits()
        settle(await api.firstSong(projectId, clipId, trackId, gainDb))
        return true
      } catch (e) {
        setError(messageOf(e))
        reloadArtifacts(['assets'])
        return false
      }
    },
    placePicture,
    takeSong,
    removeSong,
    saveResearch,
    saveBrief,
    setFormat,
    saveScene,
    saveSentence,
    rewriteSentence,
    addReference,
    referenceJobs,
    referenceErrors,
    decideReferences,
    analyzeReference,
    savePolicies: (id: string, policies: Parameters<typeof api.savePolicies>[2]) =>
      editReferences(() => api.savePolicies(projectId, id, policies)),
    correctReference: (id: string, edit: Parameters<typeof api.correctReference>[2]) =>
      editReferences(() => api.correctReference(projectId, id, edit)),
    removeReference,
    setReferenceTags,
    addTrack,
    moveTrack,
    removeTrack,
    setTrack,
    addClip,
    editClip,
    removeClip,
    moveClip,
    insertScene,
    moveScene,
    removeScene,
  }
}
