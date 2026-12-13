import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MarkTarget, Shown, ShownItem, ShownPick } from '@shared/types'
import { thumbUrl } from '../../lib/api'
import { sameSpot, useMarks } from '../../lib/marks'
import { Button } from '../parts/Button'
import { ChoiceMini, ChoiceTile } from '../parts/Choice'
import { Icon, type IconName } from '../parts/Icon'
import { Pill } from '../parts/Pill'
import { Grow } from '../parts/motion/Grow'
import { Presence } from '../parts/motion/Presence'
import { tokenPx } from '../parts/motion/values'

const TILE_CSS = tokenPx('sz-cand-min')

function itemIcon(item: ShownItem): IconName {
  switch (item.kind) {
    case 'image':
      return 'image'
    case 'video':
      return 'film'
    case 'audio':
      return 'audio'
    case 'file':
      return 'doc'
    case 'text':
      return 'bulb'
  }
}

interface ShowCardProps {
  show: Shown
  projectId: string
  picked?: ShownPick
  locked: boolean
  onPick: (pick: ShownPick) => void
  pictures?: Readonly<Record<string, string>>
}

export function ShowCard({ show, projectId, picked, locked, onPick, pictures }: ShowCardProps) {
  const pick = (item: ShownItem) => {
    if (!locked && show.pick && !picked) onPick({ show: show.id, n: item.n, name: item.name })
  }
  const words = show.pick && show.items.every((item) => item.kind === 'text')
  if (words)
    return (
      <div role="group" aria-label={show.title} className="flex flex-wrap gap-sp-1">
        {show.items.map((item) => (
          <Pill key={item.n} icon={itemIcon(item)} state={picked?.n === item.n ? 'on' : 'off'} tip={item.note} disabled={locked || Boolean(picked)} onClick={() => pick(item)}>
            {item.name}
          </Pill>
        ))}
      </div>
    )
  return <ShowBoard show={show} projectId={projectId} picked={picked} locked={locked} pick={pick} pictures={pictures} />
}

function ShowBoard({ show, projectId, picked, locked, pick, pictures }: Omit<ShowCardProps, 'onPick'> & { pick: (item: ShownItem) => void }) {
  const { t } = useTranslation()
  const board = useMarks()
  const [current, setCurrent] = useState<number | null>(null)
  const [pickedAtFirst] = useState(Boolean(picked))
  const picture = (item: ShownItem) => (item.kind === 'image' && item.file ? (pictures?.[item.file] ?? thumbUrl(projectId, item.file, TILE_CSS)) : undefined)
  const spot = (item: ShownItem): MarkTarget => ({ kind: 'shown', show: show.id, item: item.n })
  const markOf = (item: ShownItem) => board?.marks.find((m) => sameSpot(m.target, spot(item)))
  const chosen = show.items.find((item) => item.n === current)
  const chosenMark = chosen ? markOf(chosen) : undefined
  const decided = picked ? show.items.find((item) => item.n === picked.n) : undefined

  const toggleMark = () => {
    if (!board || !chosen) return
    if (chosenMark) board.remove(chosenMark.n)
    else board.add(spot(chosen), chosen.name)
  }

  return (
    <div className="flex w-[92%] flex-col gap-sp-2 rounded-lg bg-raised-2 p-sp-2">
      <div className="flex items-center gap-sp-1 px-sp-1 text-12 text-ink-2">
        <Icon name="eye" size="sm" />
        <span className="min-w-0 break-words">{show.title}</span>
        <span className="ml-auto flex-none text-ink-3 tabular-nums">{show.items.length}</span>
      </div>
      <Grow>
        {picked ? (
          <Presence show appear={!pickedAtFirst} kind="fade">
            <div className="flex items-center gap-sp-2 text-12 text-ink-2">
              {decided ? <ChoiceMini picture={picture(decided)} icon={itemIcon(decided)} /> : null}
              <Icon name="check" size="sm" />
              <span className="min-w-0 break-words">{t('show.decided', { name: picked.name })}</span>
            </div>
          </Presence>
        ) : (
          <div className="flex flex-col gap-sp-2">
            <div className="grid grid-cols-3 gap-sp-1">
              {show.items.map((item) => (
                <ChoiceTile
                  key={item.n}
                  n={item.n}
                  name={item.name}
                  note={item.note}
                  picture={picture(item)}
                  icon={itemIcon(item)}
                  current={current === item.n}
                  marked={markOf(item) ? t('show.marked') : undefined}
                  onSelect={() => setCurrent(item.n)}
                  onPick={show.pick ? () => pick(item) : undefined}
                />
              ))}
            </div>
            <div className="flex items-center gap-sp-1">
              {board ? <Button icon="pin" size="sm" tone="mark" label={t('show.mark')} pressed={Boolean(chosenMark)} disabled={!chosen} onClick={toggleMark} /> : null}
              <span className="flex-1" />
              {show.pick ? (
                <Button icon="check" size="sm" tone="primary" disabled={!chosen || locked} onClick={() => chosen && pick(chosen)}>
                  {t('show.pick')}
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </Grow>
    </div>
  )
}
