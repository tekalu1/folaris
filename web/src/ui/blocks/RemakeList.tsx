import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { RemakePlan } from '../../lib/remake'
import { Button } from '../parts/Button'
import { Dialog } from '../parts/Dialog'
import { Icon } from '../parts/Icon'

interface RemakeListProps {
  open: boolean
  anchor: RefObject<HTMLElement | null>
  plan: RemakePlan
  held?: boolean
  onMake: () => void
  onClose: () => void
}

export function RemakeList({ open, anchor, plan, held = false, onMake, onClose }: RemakeListProps) {
  const { t } = useTranslation()
  const title = plan.all ? t('remake.titleAll') : t('remake.title', { count: plan.rows.length })
  return (
    <Dialog
      open={open}
      onClose={onClose}
      anchor={anchor}
      icon="refresh"
      title={title}
      side="below"
      actions={
        <>
          <Button icon="refresh" tone="primary" disabled={held} onClick={onMake}>
            {t('remake.make')}
          </Button>
          <Button icon="close" tone="ghost" onClick={onClose}>
            {t('remake.cancel')}
          </Button>
        </>
      }
    >
      {plan.look ? <p className="text-12 leading-snug text-ink-2">{t('remake.look')}</p> : null}
      {plan.voice ? <p className="text-12 leading-snug text-ink-2">{t('remake.voices')}</p> : null}
      <ol className="flex max-h-[calc(var(--sz-btn)*6)] flex-col gap-sp-2 overflow-y-auto">
        {plan.rows.map((row) => (
          <li key={row.beatId} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-sp-2">
            <span className="text-12 leading-snug text-ink-3 tabular-nums">{String(row.n).padStart(2, '0')}</span>
            <span className="text-12 leading-snug break-words text-ink">{row.text || t('mark.empty')}</span>
            <span className="flex gap-sp-1 pt-sp-0 text-ink-3">
              {row.picture ? (
                <span role="img" aria-label={t('remake.picture')} className="flex">
                  <Icon name="image" size="xs" />
                </span>
              ) : null}
              {row.voice ? (
                <span role="img" aria-label={t('remake.voice')} className="flex">
                  <Icon name="mic" size="xs" />
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
    </Dialog>
  )
}
