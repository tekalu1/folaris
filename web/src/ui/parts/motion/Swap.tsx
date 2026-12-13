import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { SWAP_SCALE } from './presets'
import { springOf, timeOf } from './values'

interface SwapItem<K extends string> {
  key: K
  node: ReactNode
  turn?: number
}

interface SwapProps<K extends string> {
  items: SwapItem<K>[]
  active: K
  className?: string
}

export function Swap<K extends string>({ items, active, className = '' }: SwapProps<K>) {
  return (
    <span className={`grid ${className}`}>
      {items.map((item) => {
        const on = item.key === active
        return (
          <motion.span
            key={item.key}
            aria-hidden={on ? undefined : true}
            className="col-start-1 row-start-1 grid place-items-center"
            initial={false}
            animate={on ? { opacity: 1, scale: 1, rotate: 0 } : { opacity: 0, scale: SWAP_SCALE, rotate: item.turn ?? 0 }}
            transition={{ default: springOf('pop'), opacity: timeOf('fade') }}
          >
            {item.node}
          </motion.span>
        )
      })}
    </span>
  )
}
