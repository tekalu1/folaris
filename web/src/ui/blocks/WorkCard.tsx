import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { Format, WorkKind } from '../../types'
import { Button } from '../parts/Button'
import { Dialog } from '../parts/Dialog'
import { Menu } from '../parts/Menu'
import { BulgeArea } from '../parts/motion/Bulge'
import { TINT } from '../parts/motion/tint'
import { Thumb } from '../parts/Thumb'

interface WorkCardProps {
  to: string
  title: string
  kind: WorkKind
  format: Format
  when: string
  src?: string
  duration?: string
  progress?: number
  onDelete?: () => Promise<void>
  files?: { size: string; onOpen: () => void }
  compact?: boolean
}

const CARD_FOCUS = 'has-[a:focus-visible]:shadow-[0_0_0_var(--sz-ring)_var(--c-focus)]'
const META_DOT = "[&>span+span]:relative [&>span+span]:before:absolute [&>span+span]:before:-left-sp-3 [&>span+span]:before:w-sp-3 [&>span+span]:before:text-center [&>span+span]:before:content-['·']"
const SHOW_ON_HOVER = 'pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100'

export function WorkCard({ to, title, kind, format, when, src, duration, progress, onDelete, files, compact = false }: WorkCardProps) {
  const { t } = useTranslation()
  const more = useRef<HTMLButtonElement | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [asking, setAsking] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const menuId = useId()
  const kindName = t(`works.kind.${kind}`)
  const busy = progress !== undefined
  const meta = [kindName, format, busy ? t('works.making') : (duration ?? when)]

  async function remove() {
    if (!onDelete) return
    setDeleting(true)
    try {
      await onDelete()
    } finally {
      setDeleting(false)
      setAsking(false)
    }
  }

  return (
    <BulgeArea className={`group relative rounded-lg p-sp-2 hover:bg-hover has-[a:active]:bg-press ${CARD_FOCUS} ${TINT}`}>
      <Thumb src={src} tall={kind === 'short'} kind={kind} kindLabel={kindName} progress={progress} progressLabel={t('works.progress')} />
      <div className="flex items-start gap-sp-1">
        <div className="min-w-0 flex-1">
          <Link
            to={to}
            className={`mx-sp-1 block leading-snug font-med break-words text-ink outline-none after:absolute after:inset-0 after:z-3 after:rounded-lg focus-visible:outline-none ${compact ? 'mt-sp-1 text-13' : 'mt-sp-2 text-14'}`}
          >
            {title}
          </Link>
          <p className={`mx-sp-1 mt-sp-1 flex flex-wrap gap-x-sp-3 overflow-hidden text-12 text-ink-3 ${META_DOT}`}>
            {meta.map((part) => (
              <span key={part} className="whitespace-nowrap tabular-nums">
                {part}
              </span>
            ))}
          </p>
        </div>
        {onDelete ? (
          <div className={`relative z-4 mt-sp-1 flex-none ${menuOpen || asking ? '' : SHOW_ON_HOVER} ${TINT}`}>
            <Button
              ref={more}
              icon="more"
              size="sm"
              label={t('works.more', { title })}
              popup="menu"
              expanded={menuOpen}
              controls={menuId}
              onClick={() => setMenuOpen((on) => !on)}
            />
            <Menu
              id={menuId}
              open={menuOpen}
              onClose={() => setMenuOpen(false)}
              anchor={more}
              label={t('works.more', { title })}
              align="end"
              items={[
                ...(files ? [{ key: 'files', icon: 'file' as const, label: t('storage.files'), hint: files.size, popup: 'dialog' as const, onSelect: files.onOpen }] : []),
                { key: 'delete', icon: 'trash', label: t('works.delete'), onSelect: () => setAsking(true) },
              ]}
            />
            <Dialog
              open={asking}
              onClose={() => !deleting && setAsking(false)}
              anchor={more}
              icon="trash"
              title={t('works.deleteTitle', { title })}
              actions={
                <>
                  <Button icon="trash" tone="primary" disabled={deleting} onClick={() => void remove()}>
                    {t('works.delete')}
                  </Button>
                  <Button icon="close" tone="ghost" disabled={deleting} onClick={() => setAsking(false)}>
                    {t('works.cancel')}
                  </Button>
                </>
              }
            >
              <p className="text-12 leading-snug text-ink-2">{t('works.deleteBody')}</p>
            </Dialog>
          </div>
        ) : null}
      </div>
    </BulgeArea>
  )
}
