import { motion } from 'motion/react'
import { parseEase, tokenMs } from './values'
import { baseTokens } from '../../../design/tokens'

const FRAMES = [0.25, 1, 0.25]
const TIMES = [0, 0.4, 1]

export function Dots() {
  const duration = tokenMs('dur-dots') / 1000
  const step = tokenMs('dur-fade') / 1000
  const ease = parseEase(baseTokens['ease-organic'])
  return (
    <span aria-hidden="true" className="inline-flex items-center gap-sp-1 py-sp-2">
      {[0, 1, 2].map((i) => (
        <motion.i
          key={i}
          className="block size-dot rounded-pill bg-ink-3"
          initial={{ opacity: FRAMES[0] }}
          animate={{ opacity: FRAMES }}
          transition={{ duration, times: TIMES, ease: ease === 'linear' ? 'linear' : ease, repeat: Infinity, delay: i * step }}
        />
      ))}
    </span>
  )
}
