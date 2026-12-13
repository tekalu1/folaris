import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Reference } from '@shared/types'
import { hasPublicStats, recentBars, sceneNumbers } from '../../lib/reference-policy'
import { layoutScenes } from '../../lib/reference-layout'
import { ReferenceBars } from '../parts/ReferenceBars'
import { Button } from '../parts/Button'
import { Icon, type IconName } from '../parts/Icon'

interface Props {
  item: Reference
  onScene: (sceneId: string) => void
}

function Section({ icon, title, extra, children }: { icon: IconName; title: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-sp-2">
      <h3 className="flex min-h-icon items-center gap-sp-1 text-12 font-med text-ink-2">
        <Icon name={icon} size="xs" className={icon === 'sparkle' ? 'text-ai' : ''} />
        <span>{title}</span>
        {extra}
      </h3>
      {children}
    </section>
  )
}

export function ReferenceReasons({ item, onScene }: Props) {
  const { t, i18n } = useTranslation()
  const metadata = item.metadata?.availability === 'public' ? item.metadata : undefined
  const stats = metadata?.stats
  const fmt = new Intl.NumberFormat(i18n.language)
  if (!hasPublicStats(stats) || !metadata || !stats) {
    return (
      <div className="flex items-center gap-sp-2 rounded-md bg-raised p-sp-3 text-12 text-ink-3">
        <Icon name="rank" size="sm" />
        {t('references:noStats')}
      </div>
    )
  }
  const bars = recentBars(stats, metadata.videoId)
  const target = bars.find(bar => bar.target)
  const scenes = layoutScenes(item)
  const metric = (value: number | undefined, label: string) => value === undefined ? null : (
    <div className="flex flex-col gap-sp-0 rounded-md bg-raised p-sp-2" key={label}>
      <b className="break-all text-16 leading-tight font-semi tabular-nums">{fmt.format(value)}</b>
      <span className="text-11 text-ink-3">{label}</span>
    </div>
  )
  return (
    <div className="flex min-w-0 flex-col gap-sp-4 text-12 text-ink-2">
      <Section icon="rank" title={t('references:publicNumbers')}>
        <div className="grid grid-cols-2 gap-sp-1 min-[36rem]:grid-cols-4">
          {metric(stats.views, t('references:views'))}
          {metric(stats.likes, t('references:likes'))}
          {metric(stats.comments, t('references:comments'))}
          <div className="flex flex-col gap-sp-0 rounded-md bg-raised p-sp-2">
            <b className="text-14 leading-tight font-semi tabular-nums">{metadata.publishedOn}</b>
            <span className="text-11 text-ink-3">{t('references:publishedOn')}</span>
          </div>
        </div>
      </Section>
      {!!bars.length && (
        <Section icon="steps" title={t('references:recentViews', { n: bars.length })}>
          <ReferenceBars bars={bars} />
          <div className="flex items-center justify-between gap-sp-1 text-11 text-ink-3">
            <span>{t('references:oldest')}</span>
            {target && <b className="text-accent">{t('references:thisVideo', { n: fmt.format(target.views) })}</b>}
            <span>{t('references:newest')}</span>
          </div>
        </Section>
      )}
      {!!item.reasons?.length && (
        <Section icon="sparkle" title={t('references:whyGrew')} extra={<span className="rounded-pill bg-field px-sp-1 text-11 text-ink-3">{t('references:hypothesis')}</span>}>
          <div className="flex flex-col gap-sp-1">
            {item.reasons.map((reason, i) => {
              const nums = sceneNumbers(scenes, reason.sceneIds)
              return (
                <div key={`${reason.text}-${i}`} className="flex items-start gap-sp-2 rounded-md bg-raised p-sp-2 text-13 leading-snug">
                  <span className="grid size-badge flex-none place-items-center rounded-pill bg-btn-hi text-11 font-semi tabular-nums">{i + 1}</span>
                  <p className="min-w-0 flex-1 break-words">{reason.text}</p>
                  <span className="flex max-w-1/2 flex-wrap justify-end gap-sp-1">
                    {nums.map(n => (
                      <Button key={n}
                        icon="script"
                        size="sm"
                        tone="ghost"
                        onClick={() => onScene(scenes[n - 1]!.id)}
                      >
                        {t('references:scene', { n })}
                      </Button>
                    ))}
                  </span>
                </div>
              )
            })}
          </div>
        </Section>
      )}
      {!!stats.reactions?.length && (
        <Section
          icon="chat"
          title={t('references:reactions')}
          extra={stats.comments !== undefined ? <span className="text-11 text-ink-3">{t('references:reactionsBase', { n: fmt.format(stats.comments) })}</span> : undefined}
        >
          <div className="flex flex-col gap-sp-1">
            {stats.reactions.map((reaction) => (
              <div key={reaction.topic} className="flex items-center gap-sp-2 rounded-md bg-raised p-sp-2 text-13">
                <span className="min-w-0 flex-1 break-words">{reaction.topic}</span>
                <span className="flex-none tabular-nums text-ink-3">{t('references:reactionCount', { n: fmt.format(reaction.count) })}</span>
              </div>
            ))}
          </div>
        </Section>
      )}
    </div>
  )
}
