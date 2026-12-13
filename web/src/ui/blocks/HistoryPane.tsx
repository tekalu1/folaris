import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HistoryChange } from '../../lib/api'
import { Button } from '../parts/Button'
import { Icon, type IconName } from '../parts/Icon'
import { Turn } from '../parts/motion/Turn'
import { Sheet } from '../parts/Sheet'

interface HistoryPaneProps {
  place: 'side' | 'sheet' | 'inset'
  open?: boolean
  onOpenChange?: (open: boolean) => void
  historyScope?: ReturnType<typeof import('@shared/short-history').shortHistory>
  changes: readonly HistoryChange[]
  trimmed?: boolean
  viewing: number | null
  onViewing: (seq: number | null) => void
  onUndo: (seq?: number) => void
  onAskRestore: (seq: number, anchor: HTMLElement) => void
  onClose?: () => void
}

/** 「12:04」 */
function timeOf(at: string, language: string): string {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(date)
}

function dayOf(at: string, language: string): string {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(language, { month: 'long', day: 'numeric' }).format(date)
}

const isToday = (at: string): boolean => {
  const date = new Date(at)
  const now = new Date()
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
}

function iconOf(change: HistoryChange): IconName {
  if (change.kind === 'undo') return 'undo'
  if (change.kind === 'redo') return 'redo'
  if (change.kind === 'restore') return 'history'
  return change.actor === 'ai' ? 'sparkle' : 'account'
}

export function HistoryPane({ place, open = false, onOpenChange, changes, historyScope, trimmed = false, viewing, onViewing, onUndo, onAskRestore, onClose }: HistoryPaneProps) {
  const { t, i18n } = useTranslation()
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set())
  const groups = useMemo(() => {
    const out: { day: string; rows: HistoryChange[] }[] = []
    for (const change of [...changes].reverse()) {
      const day = isToday(change.at) ? t('history.today') : dayOf(change.at, i18n.language)
      const last = out.at(-1)
      if (last && last.day === day) last.rows.push(change)
      else out.push({ day, rows: [change] })
    }
    return out
  }, [changes, i18n.language, t])
  const toggle = (seq: number) =>
    setOpened((now) => {
      const next = new Set(now)
      if (next.has(seq)) next.delete(seq)
      else next.add(seq)
      return next
    })

  const row = (change: HistoryChange) => {
    const isOpen = opened.has(change.seq)
    const isSelected = viewing === change.seq
    const who = change.actor === 'ai' ? t('history.byAi') : t('history.byPerson')
    const state =
      change.kind === 'undo' ? t('history.didUndo') : change.kind === 'redo' ? t('history.didRedo') : change.kind === 'restore' ? t('history.didRestore') : ''
    const n = change.ops.length
    return (
      <div key={change.seq} className="flex flex-col gap-sp-1">
        <div className="flex min-w-0 items-center gap-sp-1">
          <div className="min-w-0 flex-1">
            <Button
              variant="menu"
              icon={iconOf(change)}
              iconTone={change.actor === 'ai' ? 'ai' : undefined}
              pressed={isSelected}
              className={isSelected ? 'bg-hover text-ink' : ''}
              onClick={() => onViewing(isSelected ? null : change.seq)}
            >
              <span className="flex min-w-0 flex-col items-start">
                <span className="max-w-full truncate text-13 text-ink">{change.summary}</span>
                <span className="text-11 text-ink-3">{`${who} · ${timeOf(change.at, i18n.language)}${state ? ` · ${state}` : ''}`}</span>
              </span>
            </Button>
          </div>
          {n > 1 ? (
            <Button
              icon="chevron"
              label={isOpen ? t('history.closeContents') : t('history.openContents')}
              size="sm"
              tone="ghost"
              expanded={isOpen}
              className="flex-none"
              lead={
                <span className="flex items-center gap-sp-0 text-12 tabular-nums text-ink-3">
                  {n}
                  <Turn on={isOpen} angle={90}>
                    <Icon name="chevron" size="xs" />
                  </Turn>
                </span>
              }
              onClick={() => toggle(change.seq)}
            />
          ) : (
            <span className="size-btn-sm flex-none" />
          )}
        </div>
        {n > 1 && isOpen ? (
          <ul className="flex flex-col gap-sp-1 pl-sp-5 text-12 text-ink-3">
            {change.ops.map((op) => (
              <li key={op.opId} className="flex items-center gap-sp-1">
                <Icon name="pencil" size="xs" />
                <span className="min-w-0">{op.summary}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {change.kept?.length ? <p className="pl-sp-5 text-11 text-ink-3">{t('history.keptLine', { names: change.kept.join('・') })}</p> : null}
        {isSelected ? (
          <div className="flex items-center gap-sp-1 pl-sp-5">
            <Button icon="history" size="sm" tone="primary" blocked={historyScope && !historyScope.restore(change.seq) ? t('history.studioOnly') : undefined} onClick={(e) => onAskRestore(change.seq, e.currentTarget)}>
              {t('history.restoreHere')}
            </Button>
            {change.kind === 'edit' ? (
              <Button icon="undo" size="sm" blocked={historyScope && !historyScope.change(change.seq) ? t('history.studioOnly') : undefined} onClick={() => onUndo(change.seq)}>
                {t('history.undoThis')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    )
  }

  const list = (extra: string) => (
    <div className={`flex flex-col gap-sp-3 ${extra}`}>
      {viewing !== null ? (
        <Button variant="menu" icon="back" onClick={() => onViewing(null)}>
          {t('history.backToNow')}
        </Button>
      ) : null}
      {groups.map((group) => (
        <div key={group.day} className="flex flex-col gap-sp-2">
          <div className="text-11 font-med text-ink-3">{group.day}</div>
          {group.rows.map(row)}
        </div>
      ))}

      {changes.length === 0 ? (
        <p className="text-12 text-ink-3">{t('history.empty')}</p>
      ) : trimmed ? (
        <p className="pt-sp-2 text-11 text-ink-3">{t('history.end')}</p>
      ) : null}
    </div>
  )

  if (place === 'inset') return list('')

  if (place === 'sheet') {
    return (
      <Sheet
        open={open}
        onOpenChange={(next) => onOpenChange?.(next)}
        label={t('history.title')}
        icon="history"
        title={t('history.title')}
        openLabel={t('history.open')}
        closeLabel={t('history.close')}
        vanish
      >
        {list('')}
      </Sheet>
    )
  }

  return (
    <aside aria-label={t('history.title')} className="flex h-full min-h-0 w-side max-w-full flex-col overflow-hidden rounded-lg bg-panel">
      <div className="flex h-head flex-none items-center gap-sp-2 pr-sp-2 pl-sp-4">
        <div className="flex min-w-0 flex-1 items-center gap-sp-2 font-med text-ink">
          <Icon name="history" />
          <span className="min-w-0 truncate">{t('history.title')}</span>
        </div>
        {onClose ? <Button icon="close" label={t('history.close')} size="sm" tone="ghost" onClick={onClose} /> : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col">{list('min-h-0 flex-1 overflow-y-auto px-sp-4 py-sp-3')}</div>
    </aside>
  )
}
