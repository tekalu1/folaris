import { motion, useReducedMotionConfig } from 'motion/react'
import type { ReactNode } from 'react'
import { loopOf } from './values'

const PULSE = [1, 0.35, 1]

export function Spin({ className = '', children }: { className?: string; children: ReactNode }) {
  const reduced = Boolean(useReducedMotionConfig())
  return (
    <motion.span
      aria-hidden="true"
      className={`inline-grid flex-none place-items-center ${className}`}
      animate={reduced ? { opacity: PULSE } : { rotate: 360 }}
      transition={loopOf(reduced ? 'pulse' : 'spin')}
    >
      {children}
    </motion.span>
  )
}
