import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RefChoice } from '../../lib/sources'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { Menu } from '../parts/Menu'
import { PresenceList } from '../parts/motion/PresenceList'

interface SourceRefsProps {
  choices: readonly RefChoice[]
  ids: readonly string[]
  max: number
  onChange: (ids: string[]) => void
}

function Attached({ choice, onRemove }: { choice: RefChoice; onRemove: () => void }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-sp-1 rounded-pill bg-field py-sp-0 pr-sp-1 pl-sp-1 text-12 leading-snug text-ink-2">
      <span className="relative grid size-sp-5 flex-none place-items-center overflow-hidden rounded-pill bg-well text-ink-3">
        {choice.picture ? <img src={choice.picture} alt="" draggable={false} className="absolute inset-0 size-full object-cover" /> : <Icon name={choice.kind === 'url' ? 'link' : 'image'} size="xs" />}
      </span>
      <span className="min-w-0 px-sp-0 break-words">{choice.title}</span>
      <Button variant="badge" tone="ghost" icon="close" label={t('source.refs.detach', { name: choice.title })} onClick={onRemove} />
    </span>
  )
}

export function SourceRefs({ choices, ids, max, onChange }: SourceRefsProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement | null>(null)
  if (choices.length === 0) return null

  const attached = ids.flatMap((id) => choices.find((c) => c.id === id) ?? [])
  const rest = choices.filter((c) => !ids.includes(c.id))
  const room = attached.length < max && rest.length > 0

  return (
    <div className="flex min-w-0 flex-col gap-sp-1" role="group" aria-label={t('source.refs.label')}>
      <span className="text-11 tracking-wide text-ink-3">{t('source.refs.label')}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-sp-1">
        <PresenceList
          className="flex min-w-0 flex-wrap items-center gap-sp-1"
          items={attached.map((c) => ({ key: c.id, node: <Attached choice={c} onRemove={() => onChange(ids.filter((x) => x !== c.id))} /> }))}
        />
        {room ? (
          <>
            <Button ref={anchor} variant="badge" tone="ghost" icon="plus" label={t('source.refs.attach')} popup="menu" expanded={open} onClick={() => setOpen((v) => !v)} />
            <Menu
              open={open}
              onClose={() => setOpen(false)}
              anchor={anchor}
              label={t('source.refs.attach')}
              items={rest.map((c) => ({ key: c.id, icon: c.kind === 'url' ? 'link' : 'image', label: c.title, onSelect: () => onChange([...ids, c.id]) }))}
            />
          </>
        ) : null}
      </div>
    </div>
  )
}
