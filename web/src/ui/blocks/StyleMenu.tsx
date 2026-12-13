import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BriefStyle, BriefStyleChosen } from '@shared/types'
import { BRIEF_STYLE_MAX_TEXT, briefStyleDone } from '@shared/brief-style'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { Pill } from '../parts/Pill'
import { Popover } from '../parts/Popover'
import { TextField } from '../parts/TextField'

type Translate = ReturnType<typeof useTranslation>['t']

export function styleText(style: BriefStyle, t: Translate): string {
  // i18n-dynamic: planDocs.brief.style.
  if (style.pick === 'auto') {
    if (style.chosen) return t('planDocs.brief.style.chosen', { chosen: t(`planDocs.brief.style.${style.chosen}`) })
    return t('planDocs.brief.style.autoValue')
  }
  if (style.pick === 'custom') return `${style.text?.trim() ?? ''} ${t('planDocs.brief.style.customOwn')}`.trim()
  return t(`planDocs.brief.style.${style.pick}`)
}

const EXAMPLES = ['compare', 'faq', 'ranking'] as const

interface StyleMenuProps {
  value: BriefStyle
  onPick: (style: BriefStyle) => void
}

export function StyleMenu({ value, onPick }: StyleMenuProps) {
  const { t } = useTranslation()
  const anchor = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [open, setOpen] = useState(false)
  const [typing, setTyping] = useState(false)
  const [text, setText] = useState('')
  const done = briefStyleDone(value)

  const close = () => {
    setOpen(false)
    setTyping(false)
  }
  const pick = (next: BriefStyle) => {
    onPick(next)
    close()
  }
  const name = (v: BriefStyleChosen) => t(`planDocs.brief.style.${v}`)
  const autoHint = value.chosen ? t('planDocs.brief.style.autoNow', { chosen: name(value.chosen) }) : t('planDocs.brief.style.autoHint')

  const option = (key: BriefStyle['pick'], icon: 'sparkle' | 'steps' | 'type', label: string, hint: string, onClick: () => void) => (
    <Button
      key={key}
      variant="menu"
      icon={icon}
      lead={value.pick === key ? <Icon name="check" size="sm" /> : <span aria-hidden="true" className="size-icon-sm" />}
      below={<span className="block text-12 whitespace-normal text-ink-3">{hint}</span>}
      onClick={onClick}
    >
      {label}
    </Button>
  )

  return (
    <>
      <Button
        ref={anchor}
        icon="steps"
        variant="menu"
        tip={t('planDocs.brief.row.style')}
        lead={<></>}
        className="-ml-sp-2"
        popup="dialog"
        expanded={open}
        controls={open ? id : undefined}
        trail={<Icon name="chevron" size="xs" />}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className={done ? '' : 'text-ink-3'}>{styleText(value, t)}</span>
      </Button>
      <Popover
        open={open}
        onClose={close}
        anchor={anchor}
        side="below"
        align="start"
        role="dialog"
        label={t('planDocs.brief.row.style')}
        id={id}
        trap
        className="flex w-new-w max-w-[calc(100vw-var(--sp-4)*2)] flex-col gap-sp-1 rounded-xl p-sp-2"
      >
        <h2 className="flex items-center gap-sp-2 px-sp-2 pt-sp-1 pb-sp-2 text-16 font-med text-ink">
          <Icon name="steps" size="sm" />
          {t('planDocs.brief.row.style')}
        </h2>
        <div role="group" aria-label={t('planDocs.brief.row.style')} className="flex flex-col">
          {option('auto', 'sparkle', t('planDocs.brief.style.auto'), autoHint, () => pick({ pick: 'auto' }))}
          {option('explain', 'steps', name('explain'), t('planDocs.brief.style.explainHint'), () => pick({ pick: 'explain' }))}
          {option('story', 'steps', name('story'), t('planDocs.brief.style.storyHint'), () => pick({ pick: 'story' }))}
          {option('roundup', 'steps', name('roundup'), t('planDocs.brief.style.roundupHint'), () => pick({ pick: 'roundup' }))}
          <span aria-hidden="true" className="mx-sp-2 my-sp-1 block h-px bg-line" />
          {option('custom', 'type', t('planDocs.brief.style.custom'), value.pick === 'custom' && value.text ? value.text : t('planDocs.brief.style.customHint'), () => {
            setTyping(true)
            setText(value.pick === 'custom' ? (value.text ?? '') : '')
          })}
        </div>
        {typing ? (
          <div className="flex flex-col gap-sp-2 px-sp-2 pt-sp-1 pb-sp-2">
            <TextField
              label={t('planDocs.brief.style.custom')}
              value={text}
              onChange={setText}
              placeholder={t('planDocs.brief.style.customPlaceholder')}
              maxLength={BRIEF_STYLE_MAX_TEXT}
              autoFocus
            />
            <div role="group" aria-label={t('planDocs.brief.style.examples')} className="flex flex-wrap gap-sp-1">
              {EXAMPLES.map((example) => (
                <Pill key={example} icon="type" onClick={() => setText(t(`planDocs.brief.style.example.${example}`))}>
                  {t(`planDocs.brief.style.example.${example}`)}
                </Pill>
              ))}
            </div>
            <div className="flex justify-end">
              <Button icon="check" size="sm" tone="primary" disabled={!text.trim()} onClick={() => pick({ pick: 'custom', text: text.trim() })}>
                {t('planDocs.brief.style.decide')}
              </Button>
            </div>
          </div>
        ) : null}
      </Popover>
    </>
  )
}