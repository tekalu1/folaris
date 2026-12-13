import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { renderTokensCss } from './render-tokens'
import { baseTokens, darkTokens, lightTokens } from './tokens'

describe('design tokens', () => {
  it("shares theme tokens", () => {
    expect(Object.keys(lightTokens)).toEqual(Object.keys(darkTokens))
  })

  it("matches theme colors", () => {
    expect(darkTokens).toMatchObject({
      'c-page': '#000000',
      'c-bg': '#0d0d0e',
      'c-panel': '#161617',
      'c-raised': '#1f1f21',
      'c-raised-2': '#29292c',
      'c-well': '#050506',
      'c-stage': '#000000',
      'c-line': 'rgb(255 255 255 / .12)',
      'c-line-2': 'rgb(255 255 255 / .26)',
      'c-hover': 'rgb(255 255 255 / .065)',
      'c-press': 'rgb(255 255 255 / .13)',
      'c-sel': 'rgb(255 255 255 / .1)',
      'c-ink': '#f4f4f5',
      'c-ink-2': '#b9b9bc',
      'c-ink-3': '#929297',
      'c-ink-4': '#6b6b70',
      'c-field': 'rgb(255 255 255 / .075)',
      'c-ind': '#3c3c40',
      'c-pri': '#f4f4f5',
      'c-on-pri': '#0d0d0e',
      'c-accent': '#5d6ef3',
      'c-accent-hi': '#7383ff',
      'c-on-accent': '#ffffff',
      'c-ai': '#ee86d6',
      'c-focus': 'rgb(255 255 255 / .45)',
      'c-btn': 'rgb(255 255 255 / .09)',
      'c-btn-hi': 'rgb(255 255 255 / .14)',
      'c-scrim': 'rgb(0 0 0 / .56)',
    })
    expect(lightTokens).toMatchObject({
      'c-page': '#e3e4e7',
      'c-bg': '#eeeff1',
      'c-panel': '#f7f7f8',
      'c-raised': '#fcfcfd',
      'c-raised-2': '#ffffff',
      'c-well': '#e6e7ea',
      'c-stage': '#0e0e10',
      'c-line': 'rgb(0 0 0 / .09)',
      'c-line-2': 'rgb(0 0 0 / .2)',
      'c-hover': 'rgb(16 17 22 / .05)',
      'c-press': 'rgb(16 17 22 / .09)',
      'c-sel': 'rgb(16 17 22 / .07)',
      'c-ink': '#1f2026',
      'c-ink-2': '#4b4c53',
      'c-ink-3': '#66676d',
      'c-ink-4': '#87888d',
      'c-field': 'rgb(16 17 22 / .065)',
      'c-ind': '#ffffff',
      'c-pri': '#111114',
      'c-on-pri': '#ffffff',
      'c-accent': '#485ae1',
      'c-accent-hi': '#3546cc',
      'c-on-accent': '#ffffff',
      'c-ai': '#b23797',
      'c-focus': 'rgb(0 0 0 / .32)',
      'c-btn': 'rgb(16 17 22 / .066)',
      'c-btn-hi': 'rgb(16 17 22 / .1)',
      'c-scrim': 'rgb(14 15 20 / .3)',
    })
  })

  it("matches dimensions, fonts and timing", () => {
    expect(baseTokens).toMatchObject({
      'font-body': '"Inter Variable", "Noto Sans JP", system-ui, sans-serif',
      'font-display': '"Instrument Serif", "Noto Sans JP", serif',
      'sp-7': '48px',
      'r-dev': '34px',
      'r-pill': '999px',
      'fs-20': '20px',
      'fs-28': '28px',
      'fs-40': '40px',
      'lh-tight': '1.12',
      'fw-semi': '600',
      'ls-display': '-0.02em',
      'sz-btn': '36px',
      'sz-btn-lg': '44px',
      'dur-fast': '120ms',
      'dur-base': '240ms',
      'dur-stagger': '34ms',
      'ease-out': 'cubic-bezier(.2, .7, .2, 1)',
      'ease-organic': 'cubic-bezier(.65, 0, .25, 1)',
      'spr-sheet': '.46',
      'icon-stroke': '1.6',
      'art-vermilion': '#e2542f',
    })
  })

  it("derives CSS from tokens", () => {
    const css = renderTokensCss()
    expect(css).toContain('@theme inline')
    expect(css).toContain('--color-accent: var(--c-accent);')
    expect(css).toContain('--spacing-btn: var(--sz-btn);')
    expect(css).toContain('--radius-dev: var(--r-dev);')
    expect(css).toContain('--text-28: var(--fs-28);')
    expect(css).toContain('--transition-duration-fast: var(--dur-fast);')
    expect(css).toContain(':root[data-theme="light"]')
    expect(css).toContain('--c-accent: #5d6ef3;')
    expect(css).toContain('--c-accent: #485ae1;')
    expect(css).toContain('--color-ground: var(--c-bg);')
    expect(css.indexOf('--c-accent: #5d6ef3;')).toBeLessThan(css.indexOf('--c-accent: #485ae1;'))
  })

  it("checks generated CSS", () => {
    const generated = readFileSync(fileURLToPath(new URL('./tokens.generated.css', import.meta.url)), 'utf8')
    expect(generated).toBe(renderTokensCss())
  })

  it("excludes legacy colors", () => {
    const css = renderTokensCss()
    expect(css).not.toContain('#faf9f7')
    expect(css).not.toContain('#2e4bd8')
  })
})
