import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import { useEffect, useRef, type ReactNode } from 'react'
import { listItemMotion } from './presets'

interface PresenceListItem {
  key: string
  node: ReactNode
}

interface PresenceListProps {
  items: readonly PresenceListItem[]
  className?: string
  itemClassName?: string
}

export function PresenceList({ items, className = '', itemClassName }: PresenceListProps) {
  const reduced = Boolean(useReducedMotionConfig())
  const shown = useRef<ReadonlySet<string> | null>(null)
  const before = shown.current
  const order = new Map<string, number>()
  if (before) for (const { key } of items) if (!before.has(key)) order.set(key, order.size)
  useEffect(() => {
    shown.current = new Set(items.map((item) => item.key))
  })

  return (
    <div className={`relative ${className}`}>
      <AnimatePresence initial={false} mode="popLayout">
        {items.map(({ key, node }) => {
          const { initial, animate, exit, transition } = listItemMotion(order.get(key) ?? 0, reduced)
          return (
            <motion.div key={key} layout={!reduced} className={itemClassName} initial={initial} animate={animate} exit={exit} transition={transition}>
              {node}
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>
  )
}
