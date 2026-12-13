import type { KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { markClock, markDoc } from '@shared/marks'
import type { Mark, MarkTarget } from '@shared/types'
import { useMarks, type MarkEntry } from '../../lib/marks'
import { Badge } from '../parts/Badge'
import { Button } from '../parts/Button'
import { Icon, type IconName } from '../parts/Icon'
import { ThumbArea, ThumbPin } from '../parts/Pin'
import { TextField } from '../parts/TextField'
import { PresenceList } from '../parts/motion/PresenceList'

function markIcon(target: MarkTarget): IconName {
  switch (target.kind) {
    case 'preview':
      if (target.layer === 'caption') return 'caption'
      return target.w !== undefined ? 'area' : 'image'
    case 'row':
      return 'grid'
    case 'source':
      return 'link'
    case 'scene':
      return 'film'
    case 'reference':
      return 'globe'
    case 'shown':
      return 'eye'
    default:
      return 'doc'
  }
}

function useMarkHead(): (target: MarkTarget) => string {
  const { t } = useTranslation()
  return (target) => {
    if (target.kind === 'preview') return t('mark.at', { scene: target.scene, time: markClock(target.time) })
    if (target.kind === 'shown') return t('mark.shown', { n: target.item })
    const doc = markDoc(target)
    // i18n-dynamic: mark.doc.
    return doc ? t(`mark.doc.${doc}`) : ''
  }
}

function MarkName({ target, label, tone }: { target: MarkTarget; label: string; tone: 'ink-2' | 'ink-3' }) {
  return (
    <span className={`flex min-w-0 items-start gap-sp-1 ${tone === 'ink-2' ? 'text-ink-2' : 'text-ink-3'}`}>
      <Icon name={markIcon(target)} size="xs" className="mt-sp-0 flex-none text-ink-3" />
      <span className="min-w-0 break-words">{label}</span>
    </span>
  )
}

function MarkChip({ mark, focusNew, onRemove, onComment, onNext }: { mark: MarkEntry; focusNew: boolean; onRemove: () => void; onComment: (text: string) => void; onNext: () => void }) {
  const { t } = useTranslation()
  const head = useMarkHead()
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    e.preventDefault()
    onNext()
  }
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-sp-2 gap-y-sp-0 rounded-md bg-raised-2 py-sp-1 pr-sp-1 pl-sp-2">
      <span className="row-span-2 mt-sp-1 self-start">
        <Badge>{mark.n}</Badge>
      </span>
      <div className="flex min-w-0 flex-wrap items-start gap-x-sp-2 pt-sp-1 text-11 leading-snug">
        <span className="flex-none whitespace-nowrap text-ink-3 tabular-nums">{head(mark.target)}</span>
        <MarkName target={mark.target} label={mark.label} tone="ink-2" />
      </div>
      <span className="row-span-2 self-start">
        <Button icon="close" size="sm" label={t('mark.remove')} onClick={onRemove} />
      </span>
      <TextField
        bare
        label={t('mark.commentLabel', { n: mark.n })}
        placeholder={t('mark.comment')}
        value={mark.comment}
        onChange={onComment}
        onKeyDown={onKeyDown}
        autoFocus={focusNew}
        className="col-start-2 w-[calc(100%+var(--sp-2))]"
      />
    </div>
  )
}

export function MarkChips({ focusNew, onNext }: { focusNew: boolean; onNext: () => void }) {
  const board = useMarks()
  if (!board || board.marks.length === 0) return null
  return (
    <PresenceList
      className="flex max-h-chips-max flex-col gap-sp-1 overflow-auto"
      items={board.marks.map((mark) => ({
        key: mark.key,
        node: <MarkChip mark={mark} focusNew={focusNew && board.focused === mark.n} onRemove={() => board.remove(mark.n)} onComment={(text) => board.comment(mark.n, text)} onNext={onNext} />,
      }))}
    />
  )
}

function RequestLine({ mark, name }: { mark: Mark; name: string }) {
  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-sp-2 gap-y-sp-0">
      <span className="row-span-2">
        <Badge>{mark.n}</Badge>
      </span>
      {mark.comment ? <q className="min-w-0 leading-snug break-words text-ink [quotes:none]">{mark.comment}</q> : null}
      <span className="col-start-2 text-11">
        <MarkName target={mark.target} label={name} tone="ink-3" />
      </span>
    </div>
  )
}

function RequestGroup({ icon, title, marks }: { icon: IconName; title: string; marks: readonly Mark[] }) {
  const { t } = useTranslation()
  const head = useMarkHead()
  if (marks.length === 0) return null
  return (
    <div className="flex flex-col gap-sp-1 rounded-md bg-raised p-sp-2 text-12">
      <span className="flex items-center gap-sp-1 text-11 text-ink-3">
        <Icon name={icon} size="xs" />
        <span>{title}</span>
      </span>
      {marks.map((m) => (
        <RequestLine key={m.n} mark={m} name={head(m.target) ? t('mark.docItem', { doc: head(m.target), label: m.label }) : m.label} />
      ))}
    </div>
  )
}

export interface SceneArt {
  src: string
  video?: boolean
}

type PreviewMark = Mark & { target: Extract<MarkTarget, { kind: 'preview' }> }

const inside = (f: number, half: string) => `clamp(${half}, ${(f * 100).toFixed(2)}%, calc(100% - ${half}))`

function SceneThumb({ art, marks }: { art: SceneArt; marks: readonly PreviewMark[] }) {
  const half = 'calc(var(--sz-badge) / 2)'
  return (
    <span aria-hidden="true" className="relative row-span-2 aspect-[9/16] h-mini flex-none overflow-hidden rounded-sm bg-stage">
      {art.video ? (
        <video src={art.src} muted playsInline preload="metadata" className="absolute inset-0 size-full object-cover" />
      ) : (
        <img src={art.src} alt="" loading="lazy" draggable={false} className="absolute inset-0 size-full object-cover" />
      )}
      {marks.map(({ n, target }) =>
        target.w !== undefined && target.h !== undefined ? (
          <ThumbArea key={`a${n}`} x={`${target.x * 100}%`} y={`${target.y * 100}%`} w={`${target.w * 100}%`} h={`${target.h * 100}%`} />
        ) : null,
      )}
      {marks.map(({ n, target }) => (
        <ThumbPin key={`n${n}`} n={n} x={inside(target.x, half)} y={inside(target.y, half)} />
      ))}
    </span>
  )
}

export function MarkRequest({ text, marks, art }: { text: string; marks: readonly Mark[]; art?: (beatId: string) => SceneArt | undefined }) {
  const { t } = useTranslation()
  const head = useMarkHead()
  const scenes = new Map<number, PreviewMark[]>()
  const docs: Mark[] = []
  const shown: Mark[] = []
  for (const m of marks) {
    if (m.target.kind === 'shown') {
      shown.push(m)
      continue
    }
    if (m.target.kind !== 'preview') {
      docs.push(m)
      continue
    }
    const list = scenes.get(m.target.scene) ?? []
    list.push(m as PreviewMark)
    scenes.set(m.target.scene, list)
  }
  return (
    <div className="flex w-[92%] flex-col gap-sp-2 rounded-lg bg-raised-2 p-sp-2">
      <p className="px-sp-2 pt-sp-1 break-words whitespace-pre-wrap text-ink">{text || t('mark.fixThese')}</p>
      {[...scenes]
        .sort((a, b) => a[0] - b[0])
        .map(([scene, list]) => {
          const picture = art?.(list[0].target.beatId)
          return (
            <div key={scene} className={`grid items-start gap-x-sp-3 gap-y-sp-1 rounded-md bg-raised text-12 ${picture ? 'grid-cols-[auto_minmax(0,1fr)] p-sp-1' : 'grid-cols-1 p-sp-2'}`}>
              {picture ? <SceneThumb art={picture} marks={list} /> : null}
              <span className={`text-11 text-ink-3 tabular-nums ${picture ? 'pt-sp-1' : ''}`}>{head(list[0].target)}</span>
              <div className="flex min-w-0 flex-col gap-sp-1 self-start">
                {list.map((m) => (
                  <RequestLine key={m.n} mark={m} name={m.label} />
                ))}
              </div>
            </div>
          )
        })}
      <RequestGroup icon="eye" title={t('mark.shownGroup')} marks={shown} />
      <RequestGroup icon="doc" title={t('mark.docs')} marks={docs} />
    </div>
  )
}
