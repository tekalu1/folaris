import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { springOf } from './values'

const LIFT_SCALE = 1.08

export function Lift({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <motion.span className="grid flex-none place-items-center" initial={false} animate={{ scale: on ? LIFT_SCALE : 1 }} transition={springOf('pop')}>
      {children}
    </motion.span>
  )
}
