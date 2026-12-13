import { useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { isTypingTarget } from '../../lib/keyboard'
import { useMarks } from '../../lib/marks'
import { Button } from '../parts/Button'
import { Dialog } from '../parts/Dialog'

interface MarkButtonProps {
  target?: 'preview' | 'doc'
}

export function MarkButton({ target = 'preview' }: MarkButtonProps) {
  const { t } = useTranslation()
  const board = useMarks()
  const anchor = useRef<HTMLButtonElement | null>(null)
  const id = useId()
  const toggle = board?.toggle

  useEffect(() => {
    if (!toggle) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'm' || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.repeat || isTypingTarget(e.target)) return
      e.preventDefault()
      toggle()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle])

  if (!board) return null
  const start = target === 'doc' ? t('mark.startDoc') : t('mark.start')
  return (
    <>
      <Button
        ref={anchor}
        icon="pin"
        tone="mark"
        pressed={board.marking}
        kbd="M"
        label={board.marking ? t('mark.end') : start}
        popup="dialog"
        expanded={board.leaving}
        controls={id}
        onClick={board.toggle}
      />
      <Dialog
        id={id}
        open={board.leaving}
        onClose={board.stay}
        anchor={anchor}
        icon="pin"
        title={t('mark.unsent', { count: board.marks.length })}
        actions={
          <>
            <Button icon="send" tone="primary" onClick={board.sendNow}>
              {t('mark.send')}
            </Button>
            <Button icon="trash" onClick={board.discard}>
              {t('mark.discard')}
            </Button>
          </>
        }
      />
    </>
  )
}
