import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hexOf, lookNow } from '@shared/text-look'
import type { Track } from '@shared/types'
import { Button } from '../../parts/Button'
import { Popover } from '../../parts/Popover'
import { TextField } from '../../parts/TextField'
import { CAP_COLORS, LAB } from './common'

// i18n-dynamic: pencil.color.
const palette = 'FFFFFF D4D6DB 8B8F98 17181B FFD84A F2913D E5484D F28CB8 9B6CF2 3F6FE0 6CC7F2 2FB5A5 3FAE5C B5D94A 8A5A3B E8D3A8'.split(' ').map(hex => '#' + hex)
const presets = [palette[0]!, palette[4]!, palette[6]!, palette[5]!]

export function usedColors(tracks: readonly Track[]) {
  return [...new Set(tracks.flatMap(row => row.kind === 'text' ? (row.clips ?? []).map(c => lookNow(c).color) : []))]
}

export function favorites(projectId: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem('folaris.colors.' + projectId) ?? '[]')
    if (Array.isArray(saved)) return saved.map(hexOf).filter((c): c is string => !!c)
  } catch { /* Storage can be disabled. */ }
  return []
}

export function ColorMenu({ projectId, tracks, color, onPick }: {
  projectId: string
  tracks: readonly Track[]
  color: string
  onPick: (color: string) => void
}) {
  const { t } = useTranslation()
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [saved, setSaved] = useState(() => favorites(projectId))
  const valid = hexOf('#' + input.trim().replace(/^#/, ''))
  const pick = (value: string) => {
    onPick(value)
    setOpen(false)
  }
  const save = () => {
    if (!valid) return
    const next = [...new Set([...saved, valid])]
    setSaved(next)
    try { localStorage.setItem('folaris.colors.' + projectId, JSON.stringify(next)) } catch { /* Keep this session's list. */ }
    pick(valid)
  }
  const swatch = (value: string) => <svg aria-hidden="true" className="block size-sp-5 rounded-sm ring-1 ring-ink-3"><rect width="100%" height="100%" fill={value} /></svg>
  const grid = (colors: string[]) => (
    <div className="grid grid-cols-8 gap-sp-1">
      {colors.map(value => {
        const named = CAP_COLORS[presets.indexOf(value)]
        return <Button key={value} size="sm" tone="ghost" icon="check" lead={swatch(value)}
          label={named ? t(`pencil.color.${named}`) : value} pressed={value === color} onClick={() => pick(value)} />
      })}
    </div>
  )
  const used = usedColors(tracks)
  return (
    <>
      <Button ref={anchor} icon="check" lead={swatch(color)} label={t('studio.textColor')} popup="dialog" expanded={open}
        onClick={() => { setInput(color.slice(1)); setOpen(!open) }} />
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} label={t('studio.textColor')} align="end" trap
        className="flex max-h-[75vh] w-max max-w-full flex-col gap-sp-2 overflow-y-auto rounded-lg p-sp-3">
        <span className={LAB}>{t('studio.favorites')}</span>
        {grid([...new Set([...presets, ...saved])])}
        <span className={LAB}>{t('studio.palette')}</span>
        {grid(palette)}
        {!!used.length && <><span className={LAB}>{t('studio.usedColors')}</span>{grid(used)}</>}
        <div className="flex items-center gap-sp-1">
          <TextField label={t('studio.hex')} value={input} onChange={setInput} className="w-[9em]"
            onKeyDown={e => { if (e.key === 'Enter' && valid) pick(valid) }} />
          <Button size="sm" icon="check" label={t('studio.trackDone')} disabled={!valid} onClick={() => valid && pick(valid)} />
          <Button size="sm" icon="plus" label={t('studio.saveColor')} disabled={!valid || presets.includes(valid) || saved.includes(valid)} onClick={save} />
        </div>
      </Popover>
    </>
  )
}
