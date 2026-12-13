import type { Transition } from 'motion/react'
import { baseTokens } from '../../../design/tokens'

export const SPRING_KINDS = ['move', 'press', 'pop', 'slide', 'sheet', 'morph'] as const
export type SpringKind = (typeof SPRING_KINDS)[number]

export const TIME_KINDS = ['fast', 'fade', 'base', 'slow'] as const
export type TimeKind = (typeof TIME_KINDS)[number]

type Bezier = readonly [number, number, number, number]

export function parseSeconds(value: string): number {
  const match = /^\s*(-?\d*\.?\d+)\s*(ms|s)\s*$/.exec(value)
  if (!match) throw new Error(`Not a time value: ${value}`)
  const n = Number(match[1])
  return match[2] === 'ms' ? n / 1000 : n
}

export function parseEase(value: string): Bezier | 'linear' {
  if (value.trim() === 'linear') return 'linear'
  const match = /^\s*cubic-bezier\(([^)]+)\)\s*$/.exec(value)
  const numbers = match?.[1].split(',').map((part) => Number(part.trim())) ?? []
  if (numbers.length !== 4 || numbers.some((n) => !Number.isFinite(n))) throw new Error(`Not an easing curve: ${value}`)
  return [numbers[0], numbers[1], numbers[2], numbers[3]]
}

export function tokenNumber(name: keyof typeof baseTokens): number {
  const n = Number(baseTokens[name])
  if (!Number.isFinite(n)) throw new Error(`Token is not a number: ${name}`)
  return n
}

export function tokenPx(name: keyof typeof baseTokens): number {
  const match = /^(-?\d*\.?\d+)px$/.exec(baseTokens[name])
  if (!match) throw new Error(`Token is not in px: ${name}`)
  return Number(match[1])
}

export function tokenMs(name: `dur-${string}` & keyof typeof baseTokens): number {
  return parseSeconds(baseTokens[name]) * 1000
}

export function springOf(kind: SpringKind): Transition {
  return {
    type: 'spring',
    visualDuration: tokenNumber(`spr-${kind}`),
    bounce: tokenNumber(`spr-${kind}-b`),
  }
}

export function loopOf(kind: 'spin' | 'pulse'): Transition {
  const name = kind === 'spin' ? 'ease-linear' : 'ease-organic'
  return {
    duration: parseSeconds(baseTokens[`dur-${kind}`]),
    ease: parseEase(baseTokens[name]) as Transition['ease'],
    repeat: Infinity,
  }
}

export function timeOf(kind: TimeKind): Transition {
  return {
    type: 'tween',
    duration: parseSeconds(baseTokens[`dur-${kind}`]),
    ease: parseEase(baseTokens['ease-out']) as Transition['ease'],
  }
}
