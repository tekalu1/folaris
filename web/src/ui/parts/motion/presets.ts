import type { MotionProps } from 'motion/react'
import { springOf, timeOf, tokenMs, tokenPx } from './values'

export const PRESENCE_KINDS = ['move', 'pop', 'slide', 'sheet', 'fade'] as const
export type PresenceKind = (typeof PRESENCE_KINDS)[number]

export const SIDES = ['up', 'down', 'left', 'right'] as const
export type Side = (typeof SIDES)[number]

const SCALE = { move: 0.96, pop: 0.94, popExit: 0.97 } as const

export const PRESS_SCALE = 0.92

export const CHIP_SCALE = 0.95

export const SWAP_SCALE = 0.4

const LIST_SCALE = 0.86

const LIST_STAGGER = 2

type Target = NonNullable<MotionProps['initial']> & object

export interface PresenceMotion {
  initial: Target
  animate: Target
  exit: Target
  transition: NonNullable<MotionProps['transition']>
}

function offset(side: Side): Target {
  const distance = tokenPx('sp-2')
  switch (side) {
    case 'up':
      return { y: -distance }
    case 'down':
      return { y: distance }
    case 'left':
      return { x: -distance }
    case 'right':
      return { x: distance }
  }
}

export function listItemMotion(order: number, reduced = false): PresenceMotion {
  const fade = timeOf('fade')
  const delay = (order * LIST_STAGGER * tokenMs('dur-stagger')) / 1000
  const small = reduced ? {} : { scale: LIST_SCALE }
  return {
    initial: { opacity: 0, ...small },
    animate: { opacity: 1, scale: 1 },
    exit: { opacity: 0, ...small, transition: fade },
    transition: { default: { ...springOf('pop'), delay }, opacity: { ...fade, delay }, layout: springOf('slide') },
  }
}

export function arrivalMotion(reduced = false): Omit<PresenceMotion, 'exit'> {
  return {
    initial: reduced ? { opacity: 0 } : { opacity: 0, y: tokenPx('sp-2') },
    animate: { opacity: 1, y: 0 },
    transition: { default: springOf('pop'), opacity: timeOf('fade') },
  }
}

export function presenceMotion(kind: PresenceKind, from: Side = 'down', reduced = false): PresenceMotion {
  const m = presenceMotionOf(kind, from)
  if (!reduced) return m
  const { transition: exitTransition } = m.exit as { transition?: PresenceMotion['transition'] }
  return { ...m, initial: { opacity: 0 }, exit: exitTransition ? { opacity: 0, transition: exitTransition } : { opacity: 0 } }
}

function presenceMotionOf(kind: PresenceKind, from: Side): PresenceMotion {
  const fade = timeOf('fade')
  const out = timeOf('base')
  const fast = timeOf('fast')
  switch (kind) {
    case 'fade':
      return { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: fade }
    case 'move':
      return {
        initial: { opacity: 0, y: tokenPx('sp-3'), scale: SCALE.move },
        animate: { opacity: 1, y: 0, scale: 1 },
        exit: { opacity: 0, scale: SCALE.move, transition: out },
        transition: { default: springOf('move'), opacity: fade },
      }
    case 'pop':
      return {
        initial: { opacity: 0, y: from === 'up' ? -tokenPx('sp-1') : tokenPx('sp-1'), scale: SCALE.pop },
        animate: { opacity: 1, y: 0, scale: 1 },
        exit: { opacity: 0, scale: SCALE.popExit, transition: fast },
        transition: { default: springOf('pop'), opacity: fade },
      }
    case 'slide':
      return {
        initial: { opacity: 0, ...offset(from) },
        animate: { opacity: 1, x: 0, y: 0 },
        exit: { opacity: 0, transition: out },
        transition: { default: springOf('slide'), opacity: fade },
      }
    case 'sheet':
      return {
        initial: { opacity: 0, y: '100%' },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: '100%', transition: { default: springOf('sheet'), opacity: out } },
        transition: { default: springOf('sheet'), opacity: fade },
      }
  }
}
