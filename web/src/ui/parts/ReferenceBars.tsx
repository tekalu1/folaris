import { useTranslation } from 'react-i18next'
import type { recentBars } from '../../lib/reference-policy'

export function ReferenceBars({ bars }: { bars: ReturnType<typeof recentBars> }) {
  const { t, i18n } = useTranslation()
  const fmt = new Intl.NumberFormat(i18n.language)
  return (
    <div className="flex h-btn-lg items-end gap-sp-1" aria-label={t('references:recentViews', { n: bars.length })}>
      {bars.map((bar) => (
        <span
          key={bar.videoId}
          role="img"
          title={fmt.format(bar.views)}
          aria-label={t('references:barViews', { n: fmt.format(bar.views) })}
          data-video-id={bar.videoId}
          data-target={bar.target ? 'true' : undefined}
          style={{ height: `${bar.height}%` }}
          className={`min-w-0 flex-1 rounded-t-xs ${bar.target ? 'bg-accent' : 'bg-line-2'}`}
        />
      ))}
    </div>
  )
}
