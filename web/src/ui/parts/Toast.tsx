import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './Button'
import { Icon, type IconName } from './Icon'
import { Presence } from './motion/Presence'
import { tokenMs } from './motion/values'

interface ToastInput {
  icon: IconName
  text: string
  action?: { label: string; onClick: () => void }
}

type ShowToast = (toast: ToastInput) => void

const ToastContext = createContext<ShowToast>(() => {})

export function useToast(): ShowToast {
  return useContext(ToastContext)
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [client, setClient] = useState(false)
  const [toast, setToast] = useState<(ToastInput & { at: number }) | null>(null)
  const [shown, setShown] = useState(false)
  const [held, setHeld] = useState(false)
  const timer = useRef(0)

  useEffect(() => setClient(true), [])

  const show = useCallback<ShowToast>((next) => {
    setToast({ ...next, at: performance.now() })
    setShown(true)
  }, [])

  useEffect(() => {
    if (!shown || held) return
    timer.current = window.setTimeout(() => setShown(false), tokenMs('dur-hint'))
    return () => window.clearTimeout(timer.current)
  }, [shown, held, toast])

  return (
    <ToastContext.Provider value={show}>
      {children}
      {client
        ? createPortal(
            <div role="status" className="pointer-events-none fixed inset-x-0 bottom-sp-5 z-90 flex justify-center px-sp-3">
              <Presence show={shown && toast !== null}>
                {toast ? (
                  <div
                    className="pointer-events-auto flex h-btn items-center gap-sp-2 rounded-lg bg-raised-2 px-sp-3 text-13 text-ink shadow-pop"
                    onPointerEnter={() => setHeld(true)}
                    onPointerLeave={() => setHeld(false)}
                  >
                    <Icon name={toast.icon} size="sm" className="text-ink-3" />
                    <span className="min-w-0 truncate">{toast.text}</span>
                    {toast.action ? (
                      <Button
                        icon="redo"
                        size="sm"
                        tone="ghost"
                        onClick={() => {
                          toast.action?.onClick()
                          setShown(false)
                        }}
                      >
                        {toast.action.label}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </Presence>
            </div>,
            document.body,
          )
        : null}
    </ToastContext.Provider>
  )
}
