import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Effect, TrackKind } from '@shared/types'
import { Button } from '../../parts/Button'
import { Menu } from '../../parts/Menu'
import { effectLines, type LineName } from '../../../lib/clip-lines'
import type { ReactNode } from 'react'
import { LAB } from './common'

// i18n-dynamic: studio.effect.
export function choices(kind: TrackKind): Effect[] {
  const fade: Effect = { kind: 'fade', inSec: 0.5, outSec: 0.5 }
  if (kind === 'text') return [{ kind: 'glow', amount: 60 }, { kind: 'rise', sec: 0.4 }, { kind: 'zoom', amount: 130 }, fade]
  if (kind === 'image' || kind === 'video') return [{ kind: 'push', amount: 30 }, { kind: 'flow', amount: 40, dir: 'r' }, fade]
  return [fade]
}

export function Effects({ kind, effects, renderValue, onChange }: { kind: TrackKind; effects: Effect[]; renderValue: (name: LineName) => ReactNode; onChange: (fx: Effect[]) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const available = choices(kind).filter(item => !effects.some(fx => fx.kind === item.kind))
  const title = t('studio.effects')
  return (
    <section className="flex flex-col gap-sp-2">
      <div className={LAB}>
        <span className="flex-1">{title}</span>
        <Button ref={anchor} icon="plus" size="sm" tone="ghost" popup="menu" expanded={open}
          disabled={!available.length} onClick={() => setOpen(!open)}>{title}</Button>
        <Menu open={open} onClose={() => setOpen(false)} anchor={anchor} label={title} align="end"
          items={available.map(item => ({ key: item.kind, label: t(`studio.effect.${item.kind}`), icon: 'plus',
            onSelect: () => onChange([...effects, item]) }))} />
      </div>
      {!effects.length && <span className="text-12 text-ink-3">{t('studio.noEffects')}</span>}
      {effects.map(fx => {
        const name = t(`studio.effect.${fx.kind}`)
        const put = (next: Effect) => onChange(effects.map(item => item === fx ? next : item))
        return (
          <div key={fx.kind} className="flex flex-col gap-sp-1">
            <div className="flex items-center justify-between text-12">
              {name}
              <Button size="sm" icon="close" label={t('studio.removeEffect', { name })} onClick={() => onChange(effects.filter(item => item !== fx))} />
            </div>
            {fx.kind === 'flow' && (
              <Button size="sm" icon={fx.dir === 'l' ? 'back' : 'arrow'} onClick={() => put({ ...fx, dir: fx.dir === 'l' ? 'r' : 'l' })}>
                {t('studio.flowDir')}
              </Button>
            )}
            {effectLines(fx).map(renderValue)}
          </div>
        )
      })}
    </section>
  )
}
