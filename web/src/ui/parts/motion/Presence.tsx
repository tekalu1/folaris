import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import type { ReactNode } from 'react'
import { presenceMotion, type PresenceKind, type Side } from './presets'

interface PresenceProps {
  show: boolean
  kind?: PresenceKind
  from?: Side
  appear?: boolean
  className?: string
  children: ReactNode
}

export function Presence({ show, kind = 'move', from, appear = false, className, children }: PresenceProps) {
  const reduced = Boolean(useReducedMotionConfig())
  const { initial, animate, exit, transition } = presenceMotion(kind, from, reduced)
  return (
    <AnimatePresence initial={appear}>
      {show ? (
        <motion.div className={className} initial={initial} animate={animate} exit={exit} transition={transition}>
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}
