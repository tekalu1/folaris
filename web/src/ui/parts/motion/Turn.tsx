import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { springOf } from './values'

const OPEN_TURN = 45

export function Turn({ on, angle = OPEN_TURN, rest = 0, children }: { on: boolean; angle?: number; rest?: number; children: ReactNode }) {
  return (
    <motion.span className="grid place-items-center" initial={false} animate={{ rotate: on ? angle : rest }} transition={springOf('pop')}>
      {children}
    </motion.span>
  )
}
