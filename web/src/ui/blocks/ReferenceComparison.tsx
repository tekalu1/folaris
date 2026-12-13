import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Similarity } from '@shared/reference-similarity'
import { Button } from '../parts/Button'

function Line({ label, parts }: { label: string; parts: string[] }) {
  return (
    <div className="grid grid-cols-[min(34%,7em)_minmax(0,1fr)] gap-sp-2 break-words leading-snug">
      <span className="text-ink-3">{label}</span>
      <p>{parts.map((part, i) => i % 2 ? <b key={i} className="font-semi text-warn">{part}</b> : part)}</p>
    </div>
  )
}

export function ReferenceComparison({ hit, close, rewrite }: {
  hit: Similarity
  close: () => void
  rewrite?: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)
  return (
    <section className="col-span-full flex min-w-0 flex-col gap-sp-2 rounded-md bg-raised px-sp-3 py-sp-2 text-12 text-ink-2">
      <Line label={t('references:ours')} parts={hit.ours} />
      <Line label={t('references:comparisonSource', { ref: hit.ref, scene: hit.scene })} parts={hit.source} />
      <p className="text-11 text-ink-3">{rewrite ? t('references:similarityHint') : t('references:splitHint')}</p>
      <div className="flex flex-wrap justify-between gap-sp-1">
        <Button icon="check" lead={false} size="sm" tone="ghost" disabled={pending} onClick={close}>{t('references:keep')}</Button>
        {rewrite && (
          <Button icon={pending ? 'spinner' : 'refresh'} size="sm" disabled={pending} onClick={async () => {
            setPending(true)
            try { await rewrite() } finally { setPending(false) }
          }}>{t('references:rewrite')}</Button>
        )}
      </div>
    </section>
  )
}
