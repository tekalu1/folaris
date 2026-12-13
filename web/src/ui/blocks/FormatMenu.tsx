import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { canvasOf, FORMATS } from '@shared/style'
import type { Format } from '../../types'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { OptionTiles } from '../parts/OptionTiles'
import { Popover } from '../parts/Popover'
import { Switch } from '../parts/Switch'
import { Grow } from '../parts/motion/Grow'
import { Presence } from '../parts/motion/Presence'

interface FormatScene {
  id: string
  n: number
}

export interface FormatOps {
  scenes: readonly FormatScene[]
  onFormat: (format: Format) => Promise<boolean>
  onRemake: (beatIds: string[]) => void
  held: boolean
}

interface FormatMenuProps extends FormatOps {
  format: Format
  look: 'chip' | 'row'
  align?: 'start' | 'end'
}

function sizeOf(format: Format): { w: number; h: number } {
  const { width, height } = canvasOf(format)
  return { w: width, h: height }
}

export function FormatMenu({ format, scenes, onFormat, onRemake, held, look, align = 'end' }: FormatMenuProps) {
  const { t } = useTranslation()
  const anchor = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [moved, setMoved] = useState(false)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (!open) return
    setMoved(false)
    setPicked(new Set())
  }, [open])

  const choose = async (next: Format) => {
    if (next === format || busy) return
    setBusy(true)
    const ok = await onFormat(next)
    setBusy(false)
    if (!ok) return
    setPicked(new Set())
    if (scenes.length === 0) setOpen(false)
    else setMoved(true)
  }
  const toggle = (beatId: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (on) next.add(beatId)
      else next.delete(beatId)
      return next
    })
  const all = scenes.length > 0 && scenes.every((scene) => picked.has(scene.id))
  const chosen = scenes.filter((scene) => picked.has(scene.id))
  const size = sizeOf(format)
  const sizeText = t('format.size', { w: size.w, h: size.h })

  const trigger =
    look === 'chip' ? (
      <Button
        ref={anchor}
        icon="layout"
        variant="badge"
        lead={<></>}
        tip={t('format.change', { format })}
        popup="dialog"
        expanded={open}
        controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        className="px-sp-2"
      >
        <span className="flex items-center gap-sp-1">
          <Icon name="layout" size="2xs" />
          {format}
        </span>
      </Button>
    ) : (
      <Button
        ref={anchor}
        icon="layout"
        variant="menu"
        tip={t('format.change', { format })}
        lead={<></>}
        className="-ml-sp-2"
        popup="dialog"
        expanded={open}
        controls={open ? id : undefined}
        trail={<Icon name="chevron" size="xs" />}
        onClick={() => setOpen((v) => !v)}
      >
        {format} <span className="text-ink-3">{sizeText}</span>
      </Button>
    )

  return (
    <>
      {trigger}
      <Popover
        open={open}
        onClose={() => !busy && setOpen(false)}
        anchor={anchor}
        side="below"
        align={align}
        role="dialog"
        label={t('format.title')}
        id={id}
        trap
        className="flex w-new-w max-w-[calc(100vw-var(--sp-4)*2)] flex-col gap-sp-3 rounded-xl p-sp-4"
      >
        <h2 className="flex items-center gap-sp-2 text-16 font-med text-ink">
          <Icon name="layout" size="sm" />
          {t('format.title')}
        </h2>
        <section aria-label={t('newWork.format')} className="flex flex-col gap-sp-2">
          <OptionTiles look="shape" label={t('newWork.format')} value={format} onChange={(f) => void choose(f)} items={FORMATS.map((f) => ({ value: f, ratio: f, label: f }))} />
          <p className="text-12 text-ink-3 tabular-nums">{sizeText}</p>
        </section>
        <Grow>
          <Presence show={moved && scenes.length > 0} kind="fade">
            <section aria-label={t('format.remakeTitle')} className="flex flex-col gap-sp-2">
              <p className="text-12 text-ink-3">{t('format.cropped')}</p>
              <div className="flex items-center gap-sp-2">
                <h3 className="min-w-0 flex-1 text-13 font-med text-ink">{t('format.remakeTitle')}</h3>
              </div>
              <ul className="flex max-h-[calc(var(--sz-wk-sub)*4)] flex-col overflow-y-auto">
                <li className="flex min-h-btn items-center gap-sp-2 px-sp-2">
                  <span className="min-w-0 flex-1 text-13 text-ink-2">{t('format.all')}</span>
                  <Switch on={all} label={t('format.all')} onChange={(on) => setPicked(new Set(on ? scenes.map((scene) => scene.id) : []))} />
                </li>
                {scenes.map((scene) => (
                  <li key={scene.id} className="flex min-h-btn items-center gap-sp-2 px-sp-2">
                    <span className="min-w-0 flex-1 text-13 text-ink-2 tabular-nums">{t('planDocs.script.scene', { n: scene.n })}</span>
                    <Switch on={picked.has(scene.id)} label={t('planDocs.script.scene', { n: scene.n })} onChange={(on) => toggle(scene.id, on)} />
                  </li>
                ))}
              </ul>
            </section>
          </Presence>
        </Grow>
        <div className="flex justify-end gap-sp-2">
          <Button icon="check" tone="ghost" onClick={() => setOpen(false)}>
            {moved ? t('format.keep') : t('format.close')}
          </Button>
          <Presence show={moved && chosen.length > 0} kind="pop">
            <Button
              icon="refresh"
              tone="primary"
              disabled={held}
              onClick={() => {
                onRemake(chosen.map((scene) => scene.id))
                setOpen(false)
              }}
            >
              {t('format.remake', { n: chosen.length })}
            </Button>
          </Presence>
        </div>
      </Popover>
    </>
  )
}
