import { forwardRef, type ReactNode } from 'react'
import { motion, useReducedMotionConfig, type HTMLMotionProps } from 'motion/react'
import { CHIP_SCALE, PRESS_SCALE } from './presets'
import { TINT } from './tint'
import { springOf, timeOf } from './values'

const REST = { scale: 1 }
const STILL = { rest: REST, hover: REST, press: REST }
const SQUEEZE = {
  button: { rest: REST, hover: REST, press: { scale: PRESS_SCALE } },
  chip: { rest: REST, hover: REST, press: { scale: CHIP_SCALE } },
  none: STILL,
}
const HOVER_LAYER = { rest: { opacity: 0 }, hover: { opacity: 1 }, press: { opacity: 1 } }

type PressableProps = Omit<HTMLMotionProps<'button'>, 'variants' | 'initial' | 'whileHover' | 'whileTap' | 'transition' | 'children'> & {
  children?: ReactNode
  paint?: 'layer' | 'class'
  squeeze?: keyof typeof SQUEEZE
}

export const Pressable = forwardRef<HTMLButtonElement, PressableProps>(function Pressable(
  { className = '', children, paint = 'layer', squeeze = 'button', ...props },
  ref,
) {
  const reduced = useReducedMotionConfig()
  const still = Boolean(reduced) || Boolean(props.disabled)
  return (
    <motion.button
      ref={ref}
      {...props}
      className={`relative isolate ${paint === 'class' ? TINT : ''} ${className}`}
      variants={still ? STILL : SQUEEZE[squeeze]}
      initial="rest"
      whileHover="hover"
      whileTap="press"
      transition={{ default: springOf('press'), opacity: timeOf('fast') }}
    >
      {paint === 'layer' ? (
        <motion.span aria-hidden="true" variants={HOVER_LAYER} className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit] bg-hover" />
      ) : null}
      {children}
    </motion.button>
  )
})
