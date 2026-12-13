import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AttachmentRef, BriefAsk, Chat, ChatEvent, Decided, Mark, PlanMode, ShownPick } from '@shared/types'
import { STUDIO_OFFER_TOOL } from '@shared/studio'
import { fileUrl, previewUrl, thumbUrl, type HistoryChange } from '../../lib/api'
import { chatOrder } from '../../lib/chatOrder'
import { whenLabel } from '../../lib/format'
import { toMarks, useMarks } from '../../lib/marks'
import { thinkingLine, type ThinkingLine } from '../../lib/thinking'
import { useAttachments } from '../../lib/useAttachments'
import { useElapsed } from '../../lib/useElapsed'
import { Button } from '../parts/Button'
import { DropArea } from '../parts/DropArea'
import { FilePicker } from '../parts/FilePicker'
import { Icon, type IconName } from '../parts/Icon'
import { Markdown } from '../parts/Markdown'
import { Menu } from '../parts/Menu'
import { Segmented } from '../parts/Segmented'
import { Sheet } from '../parts/Sheet'
import { TextArea } from '../parts/TextField'
import { Dots } from '../parts/motion/Dots'
import { Feed } from '../parts/motion/Feed'
import { Presence } from '../parts/motion/Presence'
import { PresenceList } from '../parts/motion/PresenceList'
import { tokenPx } from '../parts/motion/values'
import { AttachmentRow, MessageAttachments } from './AttachmentRow'
import { MarkChips, MarkRequest, type SceneArt } from './MarkChips'
import { ShowCard } from './ShowCard'

type ToolEvent = Extract<ChatEvent, { type: 'tool' }>

type SendFn = (text: string, attachments: AttachmentRef[], marks: Mark[], pick?: ShownPick) => void

const PREVIEW_CSS = tokenPx('sz-cmp')

const THUMB_CSS = Math.ceil((tokenPx('sz-mini') * 9) / 16)

function toolIcon(tool: string): IconName {
  if (tool.includes('research') || tool.includes('find')) return 'search'
  if (tool.includes('script')) return 'script'
  if (tool.includes('beat')) return 'layers'
  if (tool.includes('image')) return 'image'
  if (tool.includes('synth') || tool.includes('audio')) return 'audio'
  if (tool.includes('render')) return 'film'
  return 'doc'
}

function useSeconds(): (sec: number) => string {
  const { t } = useTranslation()
  return (sec) => {
    const s = Math.round(sec)
    return s < 60 ? t('chat.sec', { s }) : t('chat.min', { m: Math.floor(s / 60), s: s % 60 })
  }
}

function Who() {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-sp-1 text-11 tracking-wide text-ai">
      <Icon name="sparkle" size="xs" />
      <span>{t('chat.title')}</span>
    </div>
  )
}

export interface PictureChoice {
  now: Readonly<Record<string, ScenePicture>>
}

interface PictureOffer {
  count: number
  held: boolean
  onMake: () => void
}

function OfferCard({ event, offer }: { event: ToolEvent; offer?: PictureOffer }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-sp-2">
      <p className="text-ink">{event.label}</p>
      {offer && offer.count > 0 ? (
        <div className="flex items-center gap-sp-2">
          <Button icon="wand" tone="primary" size="sm" disabled={offer.held} onClick={offer.onMake}>
            {t('chat.picture.make')}
          </Button>
          <span className="text-12 text-ink-3">{t('chat.picture.countOnly', { n: offer.count })}</span>
        </div>
      ) : null}
    </div>
  )
}

interface ScenePicture {
  file?: string
  video?: boolean
}

function sceneArt(projectId: string, choice: PictureChoice | undefined): ((beatId: string) => SceneArt | undefined) | undefined {
  if (!choice) return undefined
  return (beatId) => {
    const now = choice.now[beatId]
    if (!now?.file) return undefined
    return now.video ? { src: fileUrl(projectId, now.file), video: true } : { src: thumbUrl(projectId, now.file, THUMB_CSS) }
  }
}

function Compare({ projectId, before, after, scene, pictures }: { projectId: string; before?: string; after?: string; scene?: number; pictures?: Readonly<Record<string, string>> }) {
  const { t } = useTranslation()
  const src = (path: string) => pictures?.[path] ?? previewUrl(projectId, path, PREVIEW_CSS)
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-sp-2">
      <div className="flex flex-col gap-sp-1 text-11 text-ink-3">
        {before ? <img src={src(before)} alt="" className="block aspect-video w-full rounded-sm bg-field object-contain" /> : <span className="block aspect-video w-full rounded-sm bg-field" />}
        <span>{scene ? t('chat.beforeScene', { scene }) : t('chat.before')}</span>
      </div>
      <Icon name="arrow" size="sm" className="text-ink-3" />
      <div className="flex flex-col gap-sp-1 text-11 text-ai">
        {after ? <img src={src(after)} alt="" className="block aspect-video w-full rounded-sm bg-field object-contain" /> : <span className="block aspect-video w-full rounded-sm bg-field" />}
        <span>{t('chat.after')}</span>
      </div>
    </div>
  )
}

function ToolCard({ event, projectId, scenes, onCancel, pictures, choice }: { event: ToolEvent; projectId: string; scenes?: readonly string[]; onCancel: () => void; pictures?: Readonly<Record<string, string>>; choice?: PictureChoice }) {
  const { t } = useTranslation()
  const seconds = useSeconds()
  const running = event.status === 'running'
  const failed = event.status === 'error'
  const ticking = useElapsed(running ? event.at : undefined)
  const sec = running ? ticking : (event.elapsedSec ?? null)
  const note = !event.progress && event.detail && event.detail.length > 16 ? event.detail : null
  const count = event.progress ? t('chat.count', { done: event.progress.done, total: event.progress.total }) : event.detail && !note ? event.detail : null
  const showSec = sec !== null && (running || failed)
  const preview = event.preview
  const at = preview?.beatId ? (scenes?.indexOf(preview.beatId) ?? -1) : -1

  return (
    <div className="flex flex-col gap-sp-2 rounded-lg bg-raised p-sp-2">
      <div className="flex items-center gap-sp-2">
        <Icon name={failed ? 'info' : toolIcon(event.tool)} size="sm" className={failed ? 'text-danger' : 'text-ink-2'} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-13 font-med text-ink">{event.label}</span>
          {note ? <span className="text-12 text-ink-3">{note}</span> : null}
        </div>
        {count || showSec ? (
          <span className="flex-none text-12 whitespace-nowrap text-ink-3">
            {count}
            {count && showSec ? ' · ' : null}
            {showSec ? <span aria-hidden="true">{seconds(sec)}</span> : null}
          </span>
        ) : null}
        {running ? <Dots /> : null}
        {running ? <Button icon="close" size="sm" label={t('chat.stop')} onClick={onCancel} /> : null}
      </div>
      {event.notes?.length ? (
        <div className="flex flex-col gap-1">
          {event.notes.map((line, i) => (
            <span key={i} className="text-12 text-ink-3">{line}</span>
          ))}
        </div>
      ) : null}
      {preview?.before || preview?.after ? <Compare projectId={projectId} before={preview.before} after={preview.after} scene={at >= 0 ? at + 1 : undefined} pictures={pictures} /> : null}

    </div>
  )
}

function Thinking({ line, onCancel }: { line: ThinkingLine; onCancel: () => void }) {
  const { t } = useTranslation()
  const seconds = useSeconds()
  const sec = useElapsed(line.startedAt)
  const label = line.label ?? (line.waiting ? t('chat.waiting') : t('chat.thinking'))
  return (
    <div className="flex flex-wrap items-center gap-x-sp-2 text-13 text-ink-3">
      <Dots />
      <span>{label}</span>
      {sec !== null && sec > 0 ? (
        <span aria-hidden="true" className="whitespace-nowrap">
          {seconds(sec)}
        </span>
      ) : null}
      <span className="flex-1" />
      <Button icon="close" size="sm" label={t('chat.stop')} onClick={onCancel} />
    </div>
  )
}

const BUBBLE = 'max-w-[88%] rounded-lg bg-raised-2 px-sp-3 py-sp-2 break-words whitespace-pre-wrap text-ink'

function Mine({ text, attachments, marks, pick, projectId, pictures, art }: { text: string; attachments?: AttachmentRef[]; marks?: Mark[]; pick?: ShownPick; projectId: string; pictures?: Readonly<Record<string, string>>; art?: (beatId: string) => SceneArt | undefined }) {
  return (
    <div className="flex flex-col items-end gap-sp-2">
      {attachments?.length ? <MessageAttachments projectId={projectId} attachments={attachments} pictures={pictures} /> : null}
      {pick ? <p className={BUBBLE}>{pick.name}</p> : null}
      {marks?.length ? <MarkRequest text={text} marks={marks} art={art} /> : text ? <p className={BUBBLE}>{text}</p> : null}
    </div>
  )
}

interface Picking {
  picks: ReadonlyMap<string, ShownPick>
  locked: boolean
  onPick: (pick: ShownPick) => void
}

function Post({ event, lead, projectId, scenes, size, onCancel, onRetry, picking, pictures, choice, offer }: { event: ChatEvent; lead: boolean; projectId: string; scenes?: readonly string[]; size: 'md' | 'lg'; onCancel: () => void; onRetry?: (how: 'again' | 'continue') => void; picking: Picking; pictures?: Readonly<Record<string, string>>; choice?: PictureChoice; offer?: PictureOffer }) {
  const { t } = useTranslation()
  if (event.type === 'user')
    return <Mine text={event.text} attachments={event.attachments} marks={event.marks} pick={event.pick} projectId={projectId} pictures={pictures} art={sceneArt(projectId, choice)} />
  let body: ReactNode
  if (event.type === 'assistant') body = <Markdown text={event.text} size={size} />
  else if (event.type === 'tool' && event.show)
    body = <ShowCard show={event.show} projectId={projectId} picked={picking.picks.get(event.show.id)} locked={picking.locked} onPick={picking.onPick} pictures={pictures} />
  else if (event.type === 'tool' && event.tool === STUDIO_OFFER_TOOL) body = <OfferCard event={event} offer={offer} />
  else if (event.type === 'tool') body = <ToolCard event={event} projectId={projectId} scenes={scenes} onCancel={onCancel} pictures={pictures} choice={choice} />
  else if (event.type === 'cancelled') body = <p className="text-ink-3">{t('chat.cancelled')}</p>
  else {
    const how = event.retry === 'continue' ? 'continue' : 'again'
    body = (
      <div className="flex items-center gap-sp-2 text-danger">
        <Icon name="info" size="sm" />
        <span className="min-w-0 flex-1">{event.text}</span>
        <Button icon={how === 'continue' ? 'play' : 'refresh'} size="sm" label={how === 'continue' ? t('chat.continue') : t('chat.retry')} disabled={!onRetry} onClick={() => onRetry?.(how)} />
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-sp-2">
      {lead ? <Who /> : null}
      {body}
    </div>
  )
}

type UserEvent = Extract<ChatEvent, { type: 'user' }>

export interface PlanAuto {
  mode?: PlanMode
  onMode: (mode: PlanMode) => void
  analyzingReferences?: boolean
  empty: readonly BriefAsk[]
  onOpen: (item: Decided['item']) => void
}

interface AutoRun {
  user: UserEvent
  lines: Decided[]
  stop: 'stop' | 'send' | null
  made: boolean
  live: boolean
  failed: ChatEvent[]
  said: ChatEvent | null
}

function mergeLines(all: readonly Decided[]): Decided[] {
  const at = new Map<Decided['item'], Decided>()
  for (const line of all) {
    const before = at.get(line.item)
    if (line.item === 'refs' && before) at.set(line.item, { ...line, count: (before.count ?? 0) + (line.count ?? 0) })
    else at.set(line.item, before ? { ...before, ...line } : line)
  }
  return [...at.values()]
}

function autoRunOf(user: UserEvent, part: readonly ChatEvent[], live: boolean): AutoRun {
  const lines = mergeLines(part.flatMap((e) => (e.type === 'tool' && e.decided ? e.decided : [])))
  const cancel = part.find((e) => e.type === 'cancelled')
  const stop = cancel?.type === 'cancelled' ? (cancel.auto ?? 'stop') : null
  const made = lines.some((line) => line.item === 'make')
  const cut = stop ? [...part].reverse().find((e) => e.type === 'tool') : undefined
  const failed = part.filter((e) => e.type === 'error' || (e.type === 'tool' && e.status === 'error' && e !== cut))
  const said = !live && !made && !stop ? ([...part].reverse().find((e) => e.type === 'assistant') ?? null) : null
  return { user, lines, stop, made, live, failed, said }
}

type Block = { kind: 'event'; event: ChatEvent } | { kind: 'auto'; run: AutoRun }

function blocksOf(events: readonly ChatEvent[], running: boolean): Block[] {
  const out: Block[] = []
  let i = 0
  while (i < events.length) {
    const event = events[i]
    if (!event) break
    if (event.type === 'user' && event.auto) {
      let j = i + 1
      while (j < events.length && events[j]?.type !== 'user') j++
      out.push({ kind: 'auto', run: autoRunOf(event, events.slice(i + 1, j), running && j === events.length) })
      i = j
      continue
    }
    if (!(event.type === 'user' && event.quiet)) out.push({ kind: 'event', event })
    i++
  }
  return out
}

export function lastAutoRun(events: readonly ChatEvent[], running: boolean): Pick<AutoRun, 'live' | 'made' | 'stop'> & { id: string } | null {
  const last = blocksOf(events, running).at(-1)
  return last?.kind === 'auto' ? { id: last.run.user.id, live: last.run.live, made: last.run.made, stop: last.run.stop } : null
}

function liveRunOf(events: readonly ChatEvent[], running: boolean): AutoRun | null {
  const last = blocksOf(events, running).at(-1)
  return last?.kind === 'auto' && last.run.live ? last.run : null
}

function useAutoText() {
  const { t } = useTranslation()
  const label = (item: Decided['item']) =>
    // i18n-dynamic: chat.auto.row.
    item === 'audience' || item === 'tone' || item === 'look' ? t(`planDocs.brief.row.${item}`) : t(`chat.auto.row.${item}`)
  const value = (line: Decided) => {
    if (line.item === 'research') return t('chat.auto.research', { n: line.count ?? 0 })
    if (line.item === 'script') return t('chat.auto.script', { n: line.count ?? 0, sec: line.sec ?? 0 })
    if (line.item === 'refs') return t('chat.auto.refs', { n: line.count ?? 0 })
    if (line.item === 'make') return t('chat.auto.make')
    return line.value ?? ''
  }
  const status = (run: AutoRun, empty: readonly BriefAsk[]) => {
    const done = new Set(run.lines.map((line) => line.item))
    const next = empty.find((item) => item !== 'theme' && !done.has(item))
    if (!done.has('script')) return next ? t('chat.auto.deciding', { item: label(next) }) : t('chat.auto.writing')
    if (!done.has('refs')) return t('chat.auto.choosing')
    return t('chat.auto.making')
  }
  return { label, value, status }
}

const LOG_LINE = 'col-span-full grid grid-cols-subgrid items-center min-h-btn-sm px-sp-2 py-sp-0 text-13 text-ink'

function AutoLog({ run, onOpen }: { run: AutoRun; onOpen?: (item: Decided['item']) => void }) {
  const { t } = useTranslation()
  const text = useAutoText()
  const items: { key: string; node: ReactNode }[] = run.lines.map((line) => {
    const cells = [
      <span key="k" className="whitespace-nowrap text-ink-3">
        {text.label(line.item)}
      </span>,
      <span key="v" className="min-w-0 break-words">
        {text.value(line)}
      </span>,
    ]
    return {
      key: line.item,
      node: onOpen ? (
        <Button variant="line" icon="check" tip={t('chat.auto.open')} onClick={() => onOpen(line.item)}>
          {cells}
        </Button>
      ) : (
        <div className={LOG_LINE}>
          <Icon name="check" size="xs" className="text-ink-3" />
          {cells}
        </div>
      ),
    }
  })
  if (run.stop)
    items.push({
      key: 'stop',
      node: (
        <div className={LOG_LINE}>
          <Icon name="pause" size="xs" className="text-ink-3" />
          <span className="whitespace-nowrap text-ink-3">{t('chat.auto.row.stop')}</span>
          <span className="min-w-0 break-words">{run.stop === 'send' ? t('chat.auto.bySend') : t('chat.auto.byStop')}</span>
        </div>
      ),
    })
  if (items.length === 0) return null
  return <PresenceList items={items} className="grid grid-cols-[auto_auto_minmax(0,1fr)] gap-x-sp-2 gap-y-sp-0" itemClassName="col-span-full grid grid-cols-subgrid" />
}

function AutoBar({ text, onStop }: { text: string; onStop: () => void }) {
  const { t } = useTranslation()
  return (
    <div role="status" className="flex items-center gap-sp-2 pb-sp-1 pl-sp-2 text-12 text-ink-2">
      <Dots />
      <span className="min-w-0 flex-1">{text}</span>
      <Button icon="pause" tone="ghost" size="sm" onClick={onStop}>
        {t('chat.stop')}
      </Button>
    </div>
  )
}

interface ThreadProps {
  projectId: string
  chatId: string | null
  events: readonly ChatEvent[]
  running: boolean
  startedAt?: string | null
  waiting: boolean
  size: 'md' | 'lg'
  onCancel: () => void
  onRetry?: (how: 'again' | 'continue') => void
  blocked: boolean
  onPick: (pick: ShownPick) => void
  scenes?: readonly string[]
  pictures?: Readonly<Record<string, string>>
  choice?: PictureChoice
  offer?: PictureOffer
  onOpen?: (item: Decided['item']) => void
  changes?: readonly HistoryChange[]
  historyScope?: ReturnType<typeof import('@shared/short-history').shortHistory>
  onUndoChange?: (seq?: number) => void
  onRedoChange?: () => void
}

function AiSays({ text, size }: { text: string; size: 'md' | 'lg' }) {
  return (
    <div className="flex flex-col gap-sp-2">
      <Who />
      <Markdown text={text} size={size} />
    </div>
  )
}

function ChangeCard({ blocked, n, undone, canRedo, onUndo, onRedo }: { blocked?: boolean; n: number; undone: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-sp-2 rounded-md bg-raised px-sp-2 py-sp-1">
      <Icon name={undone ? 'undo' : 'layers'} size="sm" className="text-ink-3" />
      <span className="min-w-0 flex-1 truncate text-12 text-ink">{undone ? t('chat.changesUndone', { count: n }) : t('chat.changes', { count: n })}</span>
      {undone ? (
        canRedo ? (
          <Button icon="redo" size="sm" tone="ghost" blocked={blocked ? t('history.studioRedo') : undefined} onClick={onRedo}>
            {t('chat.redoChange')}
          </Button>
        ) : null
      ) : (
        <Button icon="undo" size="sm" tone="ghost" blocked={blocked ? t('history.studioOnly') : undefined} onClick={onUndo}>
          {t('chat.undoChange')}
        </Button>
      )}
    </div>
  )
}

function Thread({ projectId, chatId, events, running, startedAt, waiting, size, onCancel, onRetry, blocked, onPick, scenes, pictures, choice, offer, onOpen, changes, historyScope, onUndoChange, onRedoChange }: ThreadProps) {
  const { t } = useTranslation()
  const thinking = thinkingLine([...events], running, startedAt, waiting)
  const picks = new Map<string, ShownPick>()
  for (const event of events) if (event.type === 'user' && event.pick) picks.set(event.pick.show, event.pick)
  const picking: Picking = { picks, locked: running || waiting || blocked, onPick }
  const gap = size === 'lg' ? 'pt-sp-5' : 'pt-sp-4'
  const blocks = blocksOf(chatOrder(events), running)
  const lastOffer = [...events].reverse().find((e) => e.type === 'tool' && e.tool === STUDIO_OFFER_TOOL)?.id
  const cards = new Map<string, { n: number; undone: boolean; canRedo: boolean; seq: number }>()
  if (changes?.length) {
    const users = events.filter((e) => e.type === 'user')
    const latest = changes.at(-1)
    for (const change of changes) {
      if (change.kind !== 'edit' || change.actor !== 'ai' || change.chatId !== chatId || change.turnStartedAt === undefined) continue
      let undone = false
      let undoSeq: number | undefined
      for (const later of changes) {
        if (later.seq <= change.seq) continue
        if (later.kind === 'undo' && later.targetSeq === change.seq) {
          undone = true
          undoSeq = later.seq
        } else if (undone && later.kind === 'redo' && later.targetSeq === undoSeq) {
          undone = false
          undoSeq = undefined
        }
      }
      const user = users.filter((e) => Date.parse(e.at) <= (change.turnStartedAt ?? 0)).at(-1)
      if (!user) continue
      const before = cards.get(user.id)
      if (before && before.seq > change.seq) continue
      cards.set(user.id, { n: change.ops.length, undone, canRedo: undone && latest?.seq === undoSeq, seq: change.seq })
    }
  }
  const entries: { key: string; ai: boolean; lead: boolean; turn?: string; node: ReactNode }[] = []
  const post = (event: ChatEvent, lead: boolean) => (
    <Post event={event} lead={lead} projectId={projectId} scenes={scenes} size={size} onCancel={onCancel} onRetry={onRetry} picking={picking} pictures={pictures} choice={choice} offer={event.id === lastOffer ? offer : undefined} />
  )
  let turn: string | undefined
  for (const block of blocks) {
    if (block.kind === 'event') {
      const { event } = block
      const ai = event.type !== 'user'
      if (!ai) turn = event.id
      const lead = ai && (!entries.at(-1)?.ai || event.type === 'assistant')
      entries.push({ key: event.id, ai, lead, turn, node: post(event, lead) })
      continue
    }
    const { run } = block
    const id = run.user.id
    turn = id
    if (!run.user.quiet) entries.push({ key: id, ai: false, lead: false, turn, node: post(run.user, false) })
    entries.push({
      key: `auto-${id}`,
      ai: true,
      lead: true,
      turn,
      node: (
        <div className="flex flex-col gap-sp-2">
          <Who />
          <Markdown text={t('chat.auto.intro')} size={size} />
          <AutoLog run={run} onOpen={onOpen} />
        </div>
      ),
    })
    for (const event of run.failed) entries.push({ key: event.id, ai: true, lead: false, turn, node: post(event, false) })
    if (run.said) entries.push({ key: run.said.id, ai: true, lead: true, turn, node: post(run.said, true) })
    if (run.stop === 'stop') entries.push({ key: `auto-stop-${id}`, ai: true, lead: true, turn, node: <AiSays text={t('chat.auto.stopped')} size={size} /> })
    if (run.made) entries.push({ key: `auto-done-${id}`, ai: true, lead: true, turn, node: <AiSays text={t('chat.auto.done')} size={size} /> })
  }
  const inserted = new Set<string>()
  const items: { key: string; own: boolean; node: ReactNode }[] = []
  entries.forEach((entry, i) => {
    items.push({
      key: entry.key,
      own: !entry.ai,
      node: <div className={i === 0 ? '' : entry.ai && !entry.lead ? 'pt-sp-2' : gap}>{entry.node}</div>,
    })
    const turn = entry.turn
    const card = turn ? cards.get(turn) : undefined
    if (turn && card && entries[i + 1]?.turn !== turn && !inserted.has(turn)) {
      inserted.add(turn)
      items.push({
        key: `changes-${entry.turn}`,
        own: false,
        node: (
          <div className="pt-sp-2">
            <ChangeCard blocked={historyScope && !historyScope.change(card.seq)} n={card.n} undone={card.undone} canRedo={card.canRedo} onUndo={() => onUndoChange?.(card.seq)} onRedo={() => onRedoChange?.()} />
          </div>
        ),
      })
    }
  })
  for (const [id, card] of cards) {
    if (inserted.has(id)) continue
    items.push({
      key: `changes-${id}`,
      own: false,
      node: (
        <div className={gap}>
          <ChangeCard blocked={historyScope && !historyScope.change(card.seq)} n={card.n} undone={card.undone} canRedo={card.canRedo} onUndo={() => onUndoChange?.(card.seq)} onRedo={() => onRedoChange?.()} />
        </div>
      ),
    })
  }
  const last = blocks.at(-1)
  if (thinking && !(last?.kind === 'auto' && last.run.live)) {
    const lead = !entries.at(-1)?.ai
    items.push({
      key: 'thinking',
      own: false,
      node: (
        <div className={`flex flex-col gap-sp-2 ${entries.length === 0 ? '' : lead ? gap : 'pt-sp-2'}`}>
          {lead ? <Who /> : null}
          <Thinking line={thinking} onCancel={onCancel} />
        </div>
      ),
    })
  }
  if (items.length === 0) return chatId ? <p className="py-sp-6 text-center text-ink-3">{t('chat.empty')}</p> : null
  return <Feed items={items} group={chatId} className="flex flex-col" />
}

const usedSeeds = new WeakSet<ChatSeed>()

function Composer({ projectId, running, blocked, wide, onSend, onCancel, pictures, seed, auto, live }: { projectId: string; running: boolean; blocked: boolean; wide: boolean; onSend: SendFn; onCancel: () => void; pictures?: Readonly<Record<string, string>>; seed?: ChatSeed; auto?: PlanAuto; live: AutoRun | null }) {
  const { t } = useTranslation()
  const autoText = useAutoText()
  const mode = auto?.mode
  const placeholder = mode === 'auto' ? t('chat.auto.placeholder') : t('chat.ask')
  const barText = auto && live ? (auto.analyzingReferences ? t('references:analyzing') : autoText.status(live, auto.empty)) : null
  const kept = useRef('')
  if (barText) kept.current = barText
  const [text, setText] = useState('')
  const files = useAttachments(projectId, { discard: true })
  const board = useMarks()
  const marked = (board?.marks.length ?? 0) > 0
  const ready = (text.trim().length > 0 || files.refs.length > 0 || marked) && !files.busy && !blocked
  const area = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!seed || usedSeeds.has(seed)) return
    usedSeeds.add(seed)
    setText(seed.text)
    requestAnimationFrame(() => {
      const box = area.current?.querySelector('textarea')
      if (!box) return
      box.focus({ preventScroll: true })
      box.setSelectionRange(seed.text.length, seed.text.length)
    })
  }, [seed])

  const submit = () => {
    if (!ready) return
    onSend(text.trim(), files.refs, board ? toMarks(board.marks) : [])
    setText('')
    files.clear()
    board?.sent()
  }
  const latest = useRef(submit)
  latest.current = submit
  const bind = board?.bindSender
  useEffect(() => {
    if (!bind) return
    bind(() => latest.current())
    return () => bind(null)
  }, [bind])
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    } else if (e.key === 'Escape' && running) {
      e.preventDefault()
      onCancel()
    }
  }

  return (
    <DropArea tone="composer" onFiles={files.add} disabled={blocked} className="flex flex-col gap-sp-1 rounded-lg p-sp-2 focus-within:shadow-[inset_0_0_0_var(--sz-hair)_var(--c-focus)]">
      <Presence show={barText !== null}>
        <AutoBar text={barText ?? kept.current} onStop={() => auto?.onMode('ask')} />
      </Presence>
      <MarkChips focusNew={wide} onNext={() => area.current?.querySelector('textarea')?.focus({ preventScroll: true })} />
      <AttachmentRow projectId={projectId} items={files.items} onRemove={files.remove} pictures={pictures} />
      <div ref={area} className="contents">
        <TextArea bare label={t('chat.askLabel')} placeholder={placeholder} value={text} onChange={setText} onKeyDown={onKeyDown} disabled={blocked} />
      </div>
      <div className="flex items-center gap-sp-1">
        <FilePicker label={t('attach.pick')} onPick={files.add} disabled={blocked} />
        {auto && mode ? (
          <Segmented
            label={t('chat.auto.mode')}
            value={mode}
            onChange={auto.onMode}
            items={[
              { value: 'ask', icon: 'question', text: t('chat.auto.ask'), tip: t('chat.auto.askTip') },
              { value: 'auto', icon: 'auto', text: t('chat.auto.auto'), tip: t('chat.auto.autoTip') },
            ]}
          />
        ) : null}
        <span className="flex-1" />
        <Button icon="send" tone="accent" size="sm" label={t('chat.send')} kbd="Enter" disabled={!ready} onClick={submit} />
      </div>
    </DropArea>
  )
}

function History({ chats, chatId, onSelect, onNew }: { chats: readonly Chat[]; chatId: string | null; onSelect: (id: string) => void; onNew: () => void }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement | null>(null)
  const id = useId()
  return (
    <>
      <Button ref={anchor} icon="chat" label={t('chat.history')} popup="menu" expanded={open} controls={id} onClick={() => setOpen((on) => !on)} />
      <Menu
        id={id}
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        label={t('chat.history')}
        align="end"
        items={[
          { key: 'new', icon: 'plus', label: t('chat.newChat'), onSelect: onNew },
          ...chats.map((chat) => {
            const title = chat.title || t('chat.newChat')
            const when = whenLabel(chat.updatedAt, i18n.language, t('works.now'))
            return { key: chat.id, icon: (chat.id === chatId ? 'check' : 'chat') as IconName, label: when ? t('chat.item', { title, when }) : title, onSelect: () => onSelect(chat.id) }
          }),
        ]}
      />
    </>
  )
}

interface ChatPaneBase {
  references?: ReactNode
  projectId: string
  chats: readonly Chat[]
  chatId: string | null
  events: readonly ChatEvent[]
  running: boolean
  startedAt?: string | null
  waiting?: boolean
  blocked?: boolean
  lastUser: { text: string; attachments: AttachmentRef[]; marks: Mark[]; pick?: ShownPick }
  onSelect: (id: string) => void
  onNew: () => void
  onSend: SendFn
  onCancel: () => void
  scenes?: readonly string[]
  pictures?: Readonly<Record<string, string>>
  choice?: PictureChoice
  offer?: PictureOffer
  seed?: ChatSeed
  auto?: PlanAuto
  changes?: readonly HistoryChange[]
  historyScope?: ReturnType<typeof import('@shared/short-history').shortHistory>
  onUndoChange?: (seq?: number) => void
  onRedoChange?: () => void
}

export interface ChatSeed {
  text: string
}

type ChatPaneProps = ChatPaneBase &
  (
    | {
        place: 'side'
        onClose: () => void
      }
    | {
        place: 'lead'
      }
    | {
        place: 'sheet'
        open: boolean
        onOpenChange: (open: boolean) => void
        swap?: SheetSwap
      }
  )

interface SheetSwap {
  key: string
  icon: IconName
  title: string
  closeLabel: string
  body: ReactNode
}

export function ChatPane(props: ChatPaneProps) {
  const { t } = useTranslation()
  const { projectId, chats, chatId, events, running, startedAt, waiting = false, blocked = false, lastUser, onSelect, onNew, onCancel, scenes, pictures, choice, offer, seed, auto, changes, historyScope, onUndoChange, onRedoChange } = props
  const live = liveRunOf(events, running)
  const stop = live && auto ? () => auto.onMode('ask') : onCancel
  const onSend: SendFn =
    props.place === 'sheet'
      ? (text, attachments, marks, pick) => {
          props.onSend(text, attachments, marks, pick)
          if (!props.open) props.onOpenChange(true)
        }
      : props.onSend
  const onRetry = blocked
    ? undefined
    : (how: 'again' | 'continue') =>
        how === 'continue' ? onSend(t('chat.continueAsk'), [], []) : onSend(lastUser.text, lastUser.attachments, lastUser.marks, lastUser.pick)
  const onPick = (pick: ShownPick) => onSend('', [], [], pick)
  const history = <History chats={chats} chatId={chatId} onSelect={onSelect} onNew={onNew} />
  const thread = <Thread projectId={projectId} chatId={chatId} events={events} running={running} startedAt={startedAt} waiting={waiting} size={props.place === 'lead' ? 'lg' : 'md'} onCancel={stop} onRetry={onRetry} blocked={blocked} onPick={onPick} scenes={scenes} pictures={pictures} choice={choice} offer={offer} onOpen={auto?.onOpen} changes={changes} historyScope={historyScope} onUndoChange={onUndoChange} onRedoChange={onRedoChange} />
  const composer = <Composer projectId={projectId} running={running} blocked={blocked} wide={props.place !== 'sheet'} onSend={onSend} onCancel={stop} pictures={pictures} seed={seed} auto={auto} live={live} />

  if (props.place === 'sheet') {
    const swap = props.swap
    return (
      <Sheet
        open={props.open}
        onOpenChange={props.onOpenChange}
        label={swap ? swap.title : t('frame.chat')}
        icon={swap ? swap.icon : 'sparkle'}
        iconTone={swap ? undefined : 'ai'}
        title={swap ? swap.title : t('chat.title')}
        openLabel={t('chat.open')}
        closeLabel={swap ? swap.closeLabel : t('chat.fold')}
        actions={swap ? undefined : history}
        foot={composer}
        footShown={!(props.open && swap)}
        face={swap ? swap.key : 'chat'}
      >
        {swap ? swap.body : <div className="text-13 leading-body">{thread}{props.references}</div>}
      </Sheet>
    )
  }

  if (props.place === 'lead')
    return (
      <section aria-label={t('frame.chat')} className="flex h-full min-h-0 flex-col text-14 leading-body">
        <div className="mx-auto flex w-full max-w-ch-col justify-end px-sp-3">{history}</div>
        <div aria-live="polite" className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-ch-col px-sp-3 pt-sp-5 pb-sp-3">{thread}{props.references}</div>
        </div>
        <div className="mx-auto w-full max-w-ch-col px-sp-3 pb-sp-3">{composer}</div>
      </section>
    )

  return (
    <aside aria-label={t('frame.chat')} className="flex h-full min-h-0 w-side max-w-full flex-col overflow-hidden rounded-lg bg-panel">
      <div className="flex h-head flex-none items-center gap-sp-2 pr-sp-2 pl-sp-4">
        <div className="flex min-w-0 flex-1 items-center gap-sp-2 font-med text-ink">
          <Icon name="sparkle" className="text-ai" />
          <span>{t('chat.title')}</span>
        </div>
        {history}
        <Button icon="close" label={t('chat.close')} onClick={props.onClose} />
      </div>
      <div aria-live="polite" className="min-h-0 flex-1 overflow-y-auto px-sp-4 py-sp-3 text-13 leading-body">
        {thread}
      </div>
      <div className="flex-none px-sp-3 pt-sp-2 pb-sp-3">{composer}</div>
    </aside>
  )
}
