import { AnimatePresence, animate, motion, useMotionValue, useReducedMotionConfig } from 'motion/react'
import { forwardRef, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { springOf, timeOf, tokenPx } from './values'

interface RowListItem {
  key: string
  node: ReactNode
  lift?: number
}

interface RowListProps {
  items: readonly RowListItem[]
  className?: string
  itemClassName?: string
  toTop?: number
}

export function RowList({ items, className = '', itemClassName = '', toTop }: RowListProps) {
  const reduced = Boolean(useReducedMotionConfig())
  const box = useRef<HTMLDivElement>(null)
  const seenTop = useRef(toTop)
  useEffect(() => {
    if (toTop === seenTop.current) return
    seenTop.current = toTop
    const el = box.current
    if (el && el.scrollTop > 0) el.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
  }, [toTop, reduced])
  return (
    <motion.div ref={box} layoutScroll className={`relative ${className}`}>
      <AnimatePresence initial={false} mode="popLayout">
        {items.map(({ key, node, lift }) => (
          <Row key={key} lift={lift} reduced={reduced} className={itemClassName}>
            {node}
          </Row>
        ))}
      </AnimatePresence>
    </motion.div>
  )
}

interface RowProps {
  lift: number | undefined
  reduced: boolean
  className: string
  children: ReactNode
}

const Row = forwardRef<HTMLDivElement, RowProps>(function Row({ lift, reduced, className, children }, ref) {
  const y = useMotionValue(0)
  const held = useRef(false)
  useLayoutEffect(() => {
    if (lift !== undefined) {
      held.current = true
      y.jump(lift)
      return
    }
    if (!held.current) return
    held.current = false
    if (reduced) y.jump(0)
    else animate(y, 0, springOf('move'))
  }, [lift, reduced, y])

  const shift = tokenPx('sp-2')
  const out = timeOf('base')
  return (
    <motion.div
      ref={ref}
      layout={reduced || lift !== undefined ? false : 'position'}
      className={`relative ${lift === undefined ? '' : 'z-10'} ${className}`}
      style={{ y }}
      initial={reduced ? { opacity: 0 } : { opacity: 0, x: -shift }}
      animate={{ opacity: 1, x: 0 }}
      exit={reduced ? { opacity: 0, transition: out } : { opacity: 0, x: -shift, transition: out }}
      transition={{ default: springOf('move'), opacity: timeOf('fade'), layout: springOf('slide') }}
    >
      {children}
    </motion.div>
  )
})
