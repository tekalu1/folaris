import { useTranslation } from 'react-i18next'
import { Button } from '../parts/Button'
import { Notice } from '../parts/Notice'

export function StatusLine({ text, error = false, onClose, onRetry }: { text: string; error?: boolean; onClose?: () => void; onRetry?: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-sp-2" aria-live={error ? undefined : 'polite'}>
      <div className="min-w-0 flex-1"><Notice text={text} icon={error ? 'info' : 'check'} level={error ? 'full' : 'info'} alert={error} /></div>
      {onRetry ? <Button icon="replay" size="sm" tone="plain" onClick={onRetry}>{t('progress.retryRun')}</Button> : null}
      {onClose ? <Button icon="close" size="sm" tone="ghost" label={t('progress.close')} onClick={onClose} /> : null}
    </div>
  )
}
