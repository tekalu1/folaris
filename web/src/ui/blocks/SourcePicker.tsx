import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_ATTACH } from '@shared/references'
import type { MusicTempo } from '@shared/types'
import { clockLabel } from '../../lib/format'
import { subjectOn, toggleSubject } from '../../lib/subjects'
import { attachableIds, SourceRefusal, UPLOAD_RULES, type MakeInfo, type RefChoice, type SourceFrom, type SourceItem, type SourceKind, type Sources } from '../../lib/sources'
import { Button } from '../parts/Button'
import { DropArea } from '../parts/DropArea'
import { FilePicker } from '../parts/FilePicker'
import { Icon, type IconName } from '../parts/Icon'
import { Pill } from '../parts/Pill'
import { Fill } from '../parts/motion/Fill'
import { Grow } from '../parts/motion/Grow'
import { Presence } from '../parts/motion/Presence'
import { PresenceList } from '../parts/motion/PresenceList'
import { Spin } from '../parts/motion/Spin'
import { Segmented } from '../parts/Segmented'
import { SourceRow, SourceTile } from '../parts/SourceItem'
import { SourceRefs } from './SourceRefs'
import { TextArea, TextField } from '../parts/TextField'

interface SourcePickerProps {
  kind: SourceKind
  sources: Sources
  value?: string | null
  onPick: (item: SourceItem) => void
  defaultMode?: SourceFrom
  defaultQuery?: string
  defaultPrompt?: string
  defaultMade?: SourceItem[]
  made?: SourceItem[]
  onMade?: (item: SourceItem) => void
  removal?: (item: SourceItem) => { locked: boolean; onRemove: () => void } | undefined
  rowMeta?: (item: SourceItem) => string
  defaultSong?: { tempo?: MusicTempo; words?: string }
  defaultUploaded?: SourceItem
  subjects?: readonly string[]
  references?: readonly RefChoice[]
  defaultRefIds?: readonly string[]
}

const MODES: readonly SourceFrom[] = ['find', 'make', 'up']
const MODE_ICON: Record<SourceFrom, IconName> = { find: 'search', make: 'wand', up: 'upload' }
const KIND_ICON: Record<SourceKind, IconName> = { image: 'image', video: 'film', audio: 'music', object2d: 'flat', object3d: 'cube' }
const MADE_KEEP: Partial<Record<SourceKind, number>> = { image: 6, video: 6 }
const TEMPOS: readonly MusicTempo[] = ['slow', 'normal', 'fast']
const SEARCH_WAIT_MS = 280
const SECOND_MS = 1000

const BUSY = 'flex min-h-btn items-center gap-sp-2 px-sp-2 text-12 text-ink-3'
const META = 'flex min-w-0 flex-wrap items-center gap-sp-1 text-11 text-ink-3 tabular-nums'

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
}

export function SourcePicker({ kind, sources, value, onPick, defaultMode = 'find', defaultQuery = '', defaultPrompt = '', defaultMade = [], made: madeFrom, onMade, removal, rowMeta, defaultSong, defaultUploaded, subjects = [], references = [], defaultRefIds }: SourcePickerProps) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<SourceFrom>(defaultMode)
  const [turn, setTurn] = useState(0)
  const [own, setOwn] = useState<string | null>(null)
  const current = value !== undefined ? value : own

  const [query, setQuery] = useState(defaultQuery)
  const [found, setFound] = useState<SourceItem[]>([])
  const [finding, setFinding] = useState(() => Boolean(defaultQuery.trim()))

  const [prompt, setPrompt] = useState(defaultPrompt)
  const [madeHere, setMade] = useState<SourceItem[]>(defaultMade)
  const made = madeFrom ?? madeHere
  const [tempo, setTempo] = useState<MusicTempo>(defaultSong?.tempo ?? 'normal')
  const [words, setWords] = useState(defaultSong?.words ?? '')
  const [making, setMaking] = useState(false)
  const [madeAt, setMadeAt] = useState(0)
  const [now, setNow] = useState(0)
  const [info, setInfo] = useState<MakeInfo>({})
  const [refIds, setRefIds] = useState(() => attachableIds(defaultRefIds, references))

  const [uploaded, setUploaded] = useState<SourceItem | null>(defaultUploaded ?? null)
  const [sending, setSending] = useState<{ name: string; share: number } | null>(null)

  const [problem, setProblem] = useState<string | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const makeCtl = useRef<AbortController | null>(null)
  const firstSearch = useRef(true)

  const [seenKind, setSeenKind] = useState(kind)
  if (seenKind !== kind) {
    setSeenKind(kind)
    setFound([])
    setFinding(Boolean(query.trim()))
    setMade([])
    setUploaded(null)
    setProblem(null)
    setPrompt(defaultPrompt)
  }

  const stopListening = () => {
    audio.current?.pause()
    audio.current = null
    setPlaying(null)
  }

  const fail = (err: unknown) => {
    if (isAbort(err)) return
    if (err instanceof SourceRefusal) {
      // i18n-dynamic: source.refuse.
      setProblem(t(`source.refuse.${err.reason}`, { mb: UPLOAD_RULES[kind].maxMb }))
      return
    }
    setProblem(err instanceof Error && err.message ? err.message : t('source.failed'))
  }

  const pick = (item: SourceItem) => {
    setOwn(item.key)
    onPick(item)
  }

  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setFound([])
      setFinding(false)
      return
    }
    const ctl = new AbortController()
    const go = () => {
      setFinding(true)
      sources.search(kind, q, ctl.signal).then(
        (items) => {
          if (ctl.signal.aborted) return
          setFound(items)
          setFinding(false)
        },
        (err: unknown) => {
          if (ctl.signal.aborted) return
          setFinding(false)
          fail(err)
        },
      )
    }
    if (firstSearch.current) {
      firstSearch.current = false
      go()
      return () => ctl.abort()
    }
    const timer = window.setTimeout(go, SEARCH_WAIT_MS)
    return () => {
      window.clearTimeout(timer)
      ctl.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, query, sources])

  useEffect(() => {
    let live = true
    setInfo({})
    sources.makeInfo(kind).then(
      (next) => {
        if (live) setInfo(next)
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [kind, sources])

  useEffect(() => {
    if (!making) return
    const timer = window.setInterval(() => setNow(Date.now()), SECOND_MS)
    return () => window.clearInterval(timer)
  }, [making])

  useEffect(
    () => () => {
      makeCtl.current?.abort()
      audio.current?.pause()
    },
    [],
  )

  const go = (next: SourceFrom) => {
    if (next === mode) return
    setTurn(Math.sign(MODES.indexOf(next) - MODES.indexOf(mode)))
    setMode(next)
    setProblem(null)
    stopListening()
  }

  const songPrompt = [prompt.trim(), tempo === 'normal' ? '' : t(`source.tempo.${tempo}`), words.trim()].filter(Boolean).join('、')
  const askable = kind === 'audio' ? Boolean(prompt.trim() || words.trim()) : Boolean(prompt.trim())

  const make = async () => {
    const text = kind === 'audio' ? songPrompt : prompt.trim()
    if (making || !askable || info.blocked) return
    setProblem(null)
    const started = Date.now()
    setMadeAt(started)
    setNow(started)
    setMaking(true)
    const ctl = new AbortController()
    makeCtl.current = ctl
    try {
      const item = await sources.make(kind, text, ctl.signal, kind === 'image' && refIds.length > 0 ? refIds : undefined)
      if (ctl.signal.aborted) return
      setMade((list) => [item, ...list.filter((x) => x.key !== item.key)].slice(0, MADE_KEEP[kind] ?? list.length + 1))
      onMade?.(item)
    } catch (err) {
      if (!ctl.signal.aborted) fail(err)
    } finally {
      if (!ctl.signal.aborted) setMaking(false)
    }
  }

  const upload = async (file: File) => {
    if (sending) return
    setProblem(null)
    setSending({ name: file.name, share: 0 })
    try {
      const item = await sources.upload(kind, file, (share) => setSending((s) => (s ? { ...s, share } : s)))
      setUploaded(item)
      pick(item)
    } catch (err) {
      fail(err)
    } finally {
      setSending(null)
    }
  }

  const listen = (item: SourceItem) => {
    if (playing === item.key) {
      stopListening()
      return
    }
    audio.current?.pause()
    if (!item.listen) return
    const sound = new Audio(item.listen)
    audio.current = sound
    sound.onended = () => setPlaying((p) => (p === item.key ? null : p))
    setPlaying(item.key)
    sound.play().catch(() => setPlaying((p) => (p === item.key ? null : p)))
  }

  const moveIn = (items: SourceItem[], at: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
    if (step === 0 || items.length === 0) return
    e.preventDefault()
    const j = (at + step + items.length) % items.length
    const next = items[j]
    if (!next) return
    pick(next)
    e.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[j]?.focus()
  }

  const list = (items: SourceItem[], waiting?: ReactNode): ReactNode => {
    if (kind !== 'audio') {
      return (
        <PresenceList
          className="grid grid-cols-[repeat(auto-fill,minmax(var(--sz-ed-alt),1fr))] gap-sp-1"
          items={items.map((it) => ({
            key: it.key,
            node: (
              <SourceTile
                name={it.name}
                picture={it.picture}
                video={it.video}
                length={kind === 'video' && it.durationSec !== undefined ? clockLabel(it.durationSec) : undefined}
                made={it.made}
                checked={it.key === current}
                onPick={() => pick(it)}
              />
            ),
          }))}
        />
      )
    }
    const focusAt = Math.max(
      0,
      items.findIndex((it) => it.key === current),
    )
    const rows = items.map((it, k) => ({
      key: it.key,
      node: (
        <SourceRow
          name={it.name}
          from={it.from}
          length={it.durationSec !== undefined ? clockLabel(it.durationSec) : undefined}
          meta={rowMeta?.(it)}
          removal={removal?.(it)}
          checked={it.key === current}
          playing={playing === it.key}
          canListen={Boolean(it.listen)}
          onPick={() => pick(it)}
          onListen={() => listen(it)}
          onKeyDown={moveIn(items, k)}
          tabIndex={k === focusAt ? 0 : -1}
        />
      ),
    }))
    if (waiting) rows.splice(items.filter((it) => removal?.(it)?.locked).length, 0, { key: '__making', node: <>{waiting}</> })
    return (
      <div role="radiogroup" aria-label={t('source.sounds')}>
        <PresenceList className="flex flex-col gap-sp-0" items={rows} />
      </div>
    )
  }

  const busyRow = (text: string, extra?: ReactNode) => (
    <div className={BUSY}>
      <Spin>
        <Icon name="spinner" size="sm" />
      </Spin>
      <span>{text}</span>
      {extra}
    </div>
  )

  const chips = (pressed: (subject: string) => boolean, toggle: (subject: string) => void): ReactNode =>
    subjects.length > 0 ? (
      <div role="group" aria-label={t('source.subjects')} className="flex min-w-0 flex-wrap gap-sp-1">
        {subjects.map((s) => (
          <Pill key={s} icon="tag" state={pressed(s) ? 'on' : 'off'} onClick={() => toggle(s)}>
            {s}
          </Pill>
        ))}
      </div>
    ) : null

  let pane: ReactNode
  if (mode === 'find') {
    let res: ReactNode = list(found)
    if (finding && found.length === 0) res = busyRow(t('source.finding'))
    else if (!finding && found.length === 0 && query.trim() && !problem) res = <div className={BUSY}>{t('source.none')}</div>
    pane = (
      <>
        <TextField type="search" lead="search" label={t('source.query')} value={query} onChange={setQuery} />
        {chips((s) => query.trim() === s, setQuery)}
        {res}
      </>
    )
  } else if (mode === 'make') {
    const meta = [
      kind === 'audio' ? (info.model ?? null) : null,
      info.seconds !== undefined ? t('source.seconds', { n: info.seconds }) : null,
      info.shape ?? null,
    ].filter(Boolean)
    const song = kind === 'audio'
    const waiting = making ? busyRow(t('source.making'), <span className="tabular-nums">{clockLabel((now - madeAt) / SECOND_MS)}</span>) : undefined
    pane = (
      <>
        {chips((s) => subjectOn(prompt, s), (s) => setPrompt((p) => toggleSubject(p, s)))}
        {song ? (
          <>
            {/* i18n-dynamic: source.tempo. */}
            <div className="self-start">
              <Segmented label={t('source.tempos')} items={TEMPOS.map((v) => ({ value: v, text: t(`source.tempo.${v}`) }))} value={tempo} onChange={setTempo} />
            </div>
            <TextField label={t('source.words')} labelShown={false} placeholder={t('source.words')} value={words} onChange={setWords} />
          </>
        ) : (
          <TextArea label={t('source.prompt')} rows={3} value={prompt} onChange={setPrompt} />
        )}
        {kind === 'image' ? <SourceRefs choices={references} ids={refIds} max={MAX_ATTACH} onChange={setRefIds} /> : null}
        <div className="flex items-center gap-sp-2">
          {meta.length > 0 ? (
            <span className={META}>
              <Icon name={KIND_ICON[kind]} size="xs" />
              <span>{meta.join(' · ')}</span>
            </span>
          ) : null}
          <span className="flex-1" />
          <Button icon="wand" size="sm" disabled={making || !askable || Boolean(info.blocked)} onClick={() => void make()}>
            {made.length > 0 ? t('source.makeAgain') : t('source.make')}
          </Button>
        </div>
        {info.blocked ? (
          <div className={BUSY}>
            <Icon name="info" size="sm" />
            <span>{t('source.blocked')}</span>
          </div>
        ) : null}
        {song ? (
          made.length > 0 || waiting ? (
            <>
              <div className="flex items-center gap-sp-2 text-11 tracking-wide text-ink-3">
                <span>{t('source.madeList')}</span>
                <span className="tabular-nums">{made.length}</span>
              </div>
              {list(made, waiting)}
            </>
          ) : null
        ) : waiting ? (
          waiting
        ) : made.length > 0 ? (
          list(made)
        ) : null}
      </>
    )
  } else {
    pane = (
      <>
        <DropArea tone="pick" disabled={Boolean(sending)} onFiles={(files) => files[0] && void upload(files[0])} className="flex flex-col items-center justify-center gap-sp-2 rounded-md px-sp-4 py-sp-5">
          <Icon name={KIND_ICON[kind]} size="lg" />
          <FilePicker icon="upload" label={t('source.choose')} accept={UPLOAD_RULES[kind].accept} multiple={false} disabled={Boolean(sending)} onPick={(files) => files[0] && void upload(files[0])}>
            {t('source.choose')}
          </FilePicker>
          {/* i18n-dynamic: source.limit. */}
          <span className="text-11">{t(`source.limit.${kind}`, { mb: UPLOAD_RULES[kind].maxMb })}</span>
        </DropArea>
        {sending ? (
          <div className={BUSY}>
            <Icon name="upload" size="sm" />
            <span className="min-w-0 flex-1 break-words">{sending.name}</span>
            <Fill share={sending.share} label={t('source.sending', { name: sending.name })} className="flex-1" />
          </div>
        ) : uploaded ? (
          list([uploaded])
        ) : null}
      </>
    )
  }

  return (
    <div data-source-picker="" className="flex min-w-0 flex-col gap-sp-2">
      <div className="self-start">
        {/* i18n-dynamic: source.mode. */}
        <Segmented
          label={t('source.modes')}
          items={MODES.map((m) => ({ value: m, icon: MODE_ICON[m], text: t(`source.mode.${m}`) }))}
          value={mode}
          onChange={go}
        />
      </div>
      <Grow className="min-w-0">
        <Presence key={mode} show appear={turn !== 0} kind="slide" from={turn > 0 ? 'right' : 'left'} className="flex min-w-0 flex-col gap-sp-2">
          {pane}
          {problem ? (
            <div className={BUSY}>
              <Icon name="info" size="sm" />
              <span className="min-w-0 break-words">{problem}</span>
            </div>
          ) : null}
        </Presence>
      </Grow>
    </div>
  )
}
