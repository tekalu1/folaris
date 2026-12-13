import { useTranslation } from 'react-i18next'
import type { ReferenceRows } from '../../lib/script-rows'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'

function Source({ row }: { row: ReferenceRows[number] }) {
  const { t } = useTranslation()
  return <span className="truncate" title={row.title}>{row.title} · {row.source.length
    ? t('references:targetScene', { n: row.source.join(', ') }) : t('references:sourceMissing')}</span>
}

export function ReferenceMarks({ rows, id }: { rows: ReferenceRows; id: string }) {
  const matches = rows.filter(row => row.targets.some(target => target.id === id))
  if (!matches.length) return null
  return (
    <div className="flex flex-wrap gap-sp-1 pt-sp-1">
      {matches.map(row => (
        <span key={JSON.stringify([row.refId, row.policyId])} className="inline-flex h-badge max-w-full items-center gap-sp-0 rounded-xs bg-btn px-sp-1 text-11 text-ink-2">
          <Icon name="layers" size="xs" className="flex-none" />
          <Source row={row} />
        </span>
      ))}
    </div>
  )
}

export function ReferenceResults({ rows, onJump }: { rows: ReferenceRows; onJump: (id: string) => void }) {
  const { t } = useTranslation()
  if (!rows.length) return null
  const used = rows.filter(row => row.targets.length).length
  return (
    <section className="mt-sp-3 flex min-w-0 flex-col gap-sp-2 rounded-lg bg-raised-2 p-sp-3 text-12">
      <div className="flex flex-wrap items-center gap-sp-2 font-med">
        <Icon name="layers" size="sm" />{t('references:results')}
        <span className="ml-auto text-11 text-ink-3">{t('references:useCounts', { used, skipped: rows.length - used })}</span>
      </div>
      {rows.map(row => (
        <article key={JSON.stringify([row.refId, row.policyId])} className="flex min-w-0 flex-col gap-sp-1 rounded-md bg-raised p-sp-2 hover:bg-hover">
          <div className="flex items-center gap-sp-2">
            {row.targets.length ? <Icon name="check" size="xs" className="flex-none text-accent" /> : <Icon name="minus" size="xs" className="flex-none text-ink-3" />}
            <b className="min-w-0 flex-1 break-words font-med">{row.instruction}</b>
            <span className="flex max-w-1/2 text-11 text-ink-3"><Source row={row} /></span>
          </div>
          {row.targets.length ? (
            <div className="flex flex-wrap justify-end gap-sp-1">
              {row.similar || row.rewritten ? (
                <span className="mr-auto inline-flex items-center gap-sp-0 text-11 font-med text-warn">
                  <Icon name={row.similar ? 'warn' : 'check'} size="xs" className={row.similar ? '' : 'text-ok'} />
                  {row.similar ? t('references:similar') : t('references:rewritten')}
                </span>
              ) : null}
              {row.targets.map(({ id, n }) => (
                <Button key={id} icon="script" size="sm" tone="ghost" onClick={() => onJump(id)}>
                  {t('references:targetScene', { n })}
                </Button>
              ))}
            </div>
          ) : (
            <p className="break-words text-ink-2">
              <span className="mr-sp-2 text-ink-3">{t('references:notUsed')}</span>
              {'reason' in row.outcome ? row.outcome.reason : t('references:removedLine')}
            </p>
          )}
        </article>
      ))}
    </section>
  )
}
