import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { TABBABLE, useEscapeLayer } from '../layer'
import { springOf, timeOf } from './values'

function tabbables(box: HTMLElement | null): HTMLElement[] {
  if (!box) return []
  return [...box.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => !el.closest('[inert]'))
}

interface LightboxProps {
  open: boolean
  onClose: () => void
  label: string
  children: ReactNode
}

export function Lightbox({ open, onClose, label, children }: LightboxProps) {
  const reduced = Boolean(useReducedMotionConfig())
  const [client, setClient] = useState(false)
  useEffect(() => setClient(true), [])
  const surface = useRef<HTMLDivElement | null>(null)
  const opener = useRef<HTMLElement | null>(null)

  useEscapeLayer(open, onClose)

  useLayoutEffect(() => {
    if (!open) return
    const active = document.activeElement
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null
  }, [open])
  useLayoutEffect(() => {
    if (!open || !client) return
    tabbables(surface.current)[0]?.focus({ preventScroll: true })
    const box = surface.current
    return () => {
      const active = document.activeElement
      if (!active || active === document.body || box?.contains(active)) opener.current?.focus({ preventScroll: true })
    }
  }, [open, client])

  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.defaultPrevented || e.key !== 'Tab') return
    const items = tabbables(surface.current)
    const first = items[0]
    const last = items[items.length - 1]
    if (!first) return
    const active = document.activeElement
    if (e.shiftKey ? active === first : active === last) {
      e.preventDefault()
      ;(e.shiftKey ? last : first).focus()
    }
  }

  const fade = timeOf('base')
  const away = reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }
  const here = reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }

  if (!client) return null
  return createPortal(
    <AnimatePresence>
      {open ? (
        <div key="lightbox" className="fixed inset-0 z-80">
          <motion.div aria-hidden="true" className="absolute inset-0 bg-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={fade} onClick={onClose} />
          <div className="pointer-events-none absolute inset-0 grid place-items-center p-sp-4">
            <motion.div
              ref={surface}
              role="dialog"
              aria-modal="true"
              aria-label={label}
              className="pointer-events-auto flex max-h-full max-w-full min-h-0 flex-col items-center gap-sp-3"
              initial={away}
              animate={here}
              exit={away}
              transition={reduced ? fade : { default: springOf('pop'), opacity: fade }}
              onKeyDown={keyDown}
            >
              {children}
            </motion.div>
          </div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  )
}
