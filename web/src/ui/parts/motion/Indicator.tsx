import { motion } from 'motion/react'
import type { baseTokens } from '../../../design/tokens'
import { springOf, tokenPx } from './values'

interface IndicatorProps {
  group: string
  radius?: Extract<keyof typeof baseTokens, `r-${string}`>
  className?: string
}

export function Indicator({ group, radius = 'r-sm', className = '' }: IndicatorProps) {
  return (
    <motion.span
      aria-hidden="true"
      layoutId={group}
      transition={springOf('slide')}
      style={{ borderRadius: tokenPx(radius) }}
      className={`pointer-events-none absolute inset-0 -z-10 ${className}`}
    />
  )
}
