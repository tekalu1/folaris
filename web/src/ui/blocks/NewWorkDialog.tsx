import { useEffect, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { FORMATS } from '@shared/style'
import type { Format, WorkKind } from '../../types'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { Presence } from '../parts/motion/Presence'
import { OptionTiles } from '../parts/OptionTiles'
import { Popover } from '../parts/Popover'
import { StatusLine } from './StatusLine'

export interface NewWork {
  kind: WorkKind
  format: Format
}

interface NewWorkDialogProps {
  open: boolean
  onClose: () => void
  anchor: RefObject<HTMLElement | null>
  onMake: (work: NewWork) => Promise<string | undefined>
  id?: string
}

export function NewWorkDialog({ open, onClose, anchor, onMake, id }: NewWorkDialogProps) {
  const { t } = useTranslation()
  const [kind, setKind] = useState<WorkKind>('short')
  const [format, setFormat] = useState<Format>('9:16')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  useEffect(() => {
    if (open) setError(undefined)
  }, [open])

  async function make() {
    setBusy(true)
    setError(undefined)
    const failed = await onMake({ kind, format })
    setError(failed)
    setBusy(false)
  }

  return (
    <Popover
      open={open}
      onClose={() => !busy && onClose()}
      anchor={anchor}
      side="below"
      align="end"
      role="dialog"
      label={t('newWork.title')}
      id={id}
      trap
      className="flex w-new-w max-w-[calc(100vw-var(--sp-4)*2)] flex-col gap-sp-3 rounded-xl p-sp-4"
    >
      <h2 className="flex items-center gap-sp-2 text-16 font-med text-ink">
        <Icon name="plus" size="sm" />
        {t('newWork.title')}
      </h2>
      <section aria-label={t('newWork.format')} className="flex flex-col gap-sp-2">
        <p className="text-12 text-ink-3">{t('newWork.format')}</p>
        <OptionTiles look="shape" label={t('newWork.format')} value={format} onChange={setFormat} items={FORMATS.map((f) => ({ value: f, ratio: f, label: f }))} />
      </section>
      <section aria-label={t('newWork.kind')} className="flex flex-col gap-sp-2">
        <p className="text-12 text-ink-3">{t('newWork.kind')}</p>
        <OptionTiles
          look="row"
          label={t('newWork.kind')}
          value={kind}
          onChange={setKind}
          items={[
            { value: 'short', icon: 'short', label: t('works.kind.short') },
            { value: 'studio', icon: 'studio', label: t('works.kind.studio') },
          ]}
        />
      </section>
      <Presence show={Boolean(error)} kind="fade">
        {error ? <StatusLine error text={error} /> : null}
      </Presence>
      <div className="flex justify-end gap-sp-2">
        <Button icon="close" tone="ghost" disabled={busy} onClick={onClose}>
          {t('newWork.cancel')}
        </Button>
        <Button icon="check" tone="primary" disabled={busy} onClick={() => void make()}>
          {t('newWork.make')}
        </Button>
      </div>
    </Popover>
  )
}
