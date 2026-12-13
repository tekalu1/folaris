import { MotionConfig } from 'motion/react'
import type { ReactNode } from 'react'
import { springOf } from './values'

export function MotionProvider({ reducedMotion = 'user', children }: { reducedMotion?: 'user' | 'always'; children: ReactNode }) {
  return (
    <MotionConfig reducedMotion={reducedMotion} transition={springOf('move')}>
      {children}
    </MotionConfig>
  )
}
