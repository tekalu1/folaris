import { motion } from 'motion/react'
import { springOf } from './values'

export function Knob({ on }: { on: boolean }) {
  return (
    <span aria-hidden="true" className={`block h-[calc(var(--sz-swt-k)+2*var(--sp-0))] w-swt rounded-pill p-sp-0 ${on ? 'bg-accent' : 'bg-line-2'}`}>
      <motion.span className="block h-swt-k w-[calc(var(--sz-swt)-var(--sz-swt-k)-2*var(--sp-0))]" initial={false} animate={{ x: on ? '100%' : '0%' }} transition={springOf('pop')}>
        <span className={`block size-swt-k rounded-pill shadow-pin ${on ? 'bg-on-accent' : 'bg-raised-2'}`} />
      </motion.span>
    </span>
  )
}
