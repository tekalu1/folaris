import { motion, useReducedMotionConfig, type HTMLMotionProps } from 'motion/react'
import { springOf } from './values'

export function Morph({ children, only, ...props }: Omit<HTMLMotionProps<'div'>, 'layout' | 'transition'> & { only?: 'position' }) {
  const reduced = Boolean(useReducedMotionConfig())
  return (
    <motion.div {...props} layout={reduced ? false : (only ?? true)} transition={{ layout: springOf('morph') }}>
      {children}
    </motion.div>
  )
}
