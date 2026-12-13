import { motion, useReducedMotionConfig } from 'motion/react'
import { loopOf, parseEase, timeOf, tokenMs } from './values'
import { baseTokens } from '../../../design/tokens'

const HIGH = [0.25, 1, 0.25]
const LOW = 0.25
const STILL = 0.6
const PULSE = [1, 0.35, 1]

export function Level({ on, bars, className = '' }: { on: boolean; bars: number; className?: string }) {
  const reduced = Boolean(useReducedMotionConfig())
  const duration = tokenMs('dur-slow') / 1000
  const step = tokenMs('dur-stagger') / 1000
  const ease = parseEase(baseTokens['ease-organic'])
  return (
    <span aria-hidden="true" className={`flex min-w-0 items-center gap-hair ${className}`}>
      {Array.from({ length: bars }, (_, k) => (
        <motion.i
          key={k}
          className={`block h-full max-w-lv-bar flex-1 rounded-pill ${on ? 'bg-accent' : 'bg-ink-4'}`}
          initial={false}
          style={reduced ? { scaleY: on ? STILL : LOW } : undefined}
          animate={reduced ? { opacity: on ? PULSE : 1 } : { scaleY: on ? HIGH : LOW, opacity: 1 }}
          transition={
            reduced
              ? on
                ? loopOf('pulse')
                : timeOf('fade')
              : on
                ? { duration, ease: ease === 'linear' ? 'linear' : ease, repeat: Infinity, delay: k * step }
                : timeOf('fast')
          }
        />
      ))}
    </span>
  )
}
