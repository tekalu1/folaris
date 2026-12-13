import { describe, expect, it } from 'vitest'
import { baseTokens } from '../../../design/tokens'
import { PRESENCE_KINDS, SIDES, listItemMotion, presenceMotion } from './presets'
import { SPRING_KINDS, TIME_KINDS, parseEase, parseSeconds, springOf, timeOf, tokenMs, tokenNumber, tokenPx } from './values'

describe("token parsing", () => {
  it("converts times to seconds", () => {
    expect(parseSeconds('120ms')).toBeCloseTo(0.12)
    expect(parseSeconds('.5s')).toBe(0.5)
    expect(() => parseSeconds('fast')).toThrow(/Not a time value/)
  })

  it("reads cubic curves", () => {
    expect(parseEase('cubic-bezier(.2, .7, .2, 1)')).toEqual([0.2, 0.7, 0.2, 1])
    expect(parseEase('linear')).toBe('linear')
    expect(() => parseEase('ease-in')).toThrow(/Not an easing curve/)
    expect(() => parseEase('cubic-bezier(1, 2, 3)')).toThrow(/Not an easing curve/)
  })

  it("parses numbers and pixels", () => {
    expect(tokenNumber('spr-move')).toBe(0.42)
    expect(tokenPx('sp-3')).toBe(12)
    expect(() => tokenNumber('sp-3')).toThrow(/not a number/)
    expect(() => tokenPx('spr-move')).toThrow(/not in px/)
  })

  it("converts delays to milliseconds", () => {
    expect(tokenMs('dur-tip')).toBeCloseTo(Number(/^(\d+)ms$/.exec(baseTokens['dur-tip'])?.[1]))
    expect(tokenMs('dur-tipgap')).toBeCloseTo(Number(/^(\d+)ms$/.exec(baseTokens['dur-tipgap'])?.[1]))
  })
})

describe("derives motion from tokens", () => {
  it("reads spring presets", () => {
    const fromTokens = Object.keys(baseTokens)
      .map((name) => /^spr-([a-z]+)-b$/.exec(name)?.[1])
      .filter(Boolean)
    expect(new Set(fromTokens)).toEqual(new Set(SPRING_KINDS))
    expect(Object.keys(baseTokens).filter((name) => /^spr-[a-z]+$/.test(name)).length).toBe(SPRING_KINDS.length)
  })

  it.each(SPRING_KINDS)('matches spring %s duration and bounce', (kind) => {
    expect(springOf(kind)).toEqual({ type: 'spring', visualDuration: Number(baseTokens[`spr-${kind}`]), bounce: Number(baseTokens[`spr-${kind}-b`]) })
  })

  it.each(TIME_KINDS)('matches duration and easing for %s', (kind) => {
    const t = timeOf(kind)
    expect(t).toEqual({ type: 'tween', duration: parseSeconds(baseTokens[`dur-${kind}`]), ease: parseEase(baseTokens['ease-out']) })
  })
})

describe("enter and exit", () => {
  it.each(PRESENCE_KINDS)('fades %s in and out', (kind) => {
    const m = presenceMotion(kind)
    expect(m.initial).toMatchObject({ opacity: 0 })
    expect(m.animate).toMatchObject({ opacity: 1 })
    expect(m.exit).toMatchObject({ opacity: 0 })
  })

  it("fades without transforms", () => {
    const m = presenceMotion('fade')
    for (const target of [m.initial, m.animate, m.exit]) expect(Object.keys(target)).toEqual(['opacity'])
    expect(m.transition).toEqual(timeOf('fade'))
  })

  it("moves and scales", () => {
    for (const [kind, spring] of [['move', 'move'], ['pop', 'pop']] as const) {
      const m = presenceMotion(kind)
      expect(m.transition).toEqual({ default: springOf(spring), opacity: timeOf('fade') })
      expect(m.initial).toMatchObject({ y: expect.any(Number), scale: expect.any(Number) })
    }
  })

  it("slides along the specified axis", () => {
    const offset = tokenPx('sp-2')
    expect(presenceMotion('slide', 'left').initial).toMatchObject({ x: -offset })
    expect(presenceMotion('slide', 'right').initial).toMatchObject({ x: offset })
    expect(presenceMotion('slide', 'up').initial).toMatchObject({ y: -offset })
    expect(presenceMotion('slide', 'down').initial).toMatchObject({ y: offset })
    expect(SIDES).toHaveLength(4)
    expect(presenceMotion('sheet').initial).toMatchObject({ y: '100%' })
  })

  it.each(PRESENCE_KINDS)('uses only opacity for reduced motion %s', (kind) => {
    const m = presenceMotion(kind, 'up', true)
    expect(m.initial).toEqual({ opacity: 0 })
    expect(Object.keys(m.exit).filter((key) => key !== 'transition')).toEqual(['opacity'])
  })

  it("respects reduced motion", () => {
    expect(listItemMotion(0).exit).toMatchObject({ scale: expect.any(Number) })
    const m = listItemMotion(2, true)
    expect(m.initial).toEqual({ opacity: 0 })
    expect(Object.keys(m.exit).filter((key) => key !== 'transition')).toEqual(['opacity'])
  })
})
