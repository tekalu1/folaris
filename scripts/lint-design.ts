
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'ts5'
import { designTokens } from '../web/src/design/tokens.ts'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const SCAN_DIRS = ['web/src']
const EXT = new Set(['.css', '.ts', '.tsx'])
const EXCLUDE = [/\.test\.tsx?$/, /^web\/src\/design\//, /^web\/src\/i18n\/locales\//]

export type Rule = 'raw-color' | 'raw-px' | 'raw-ms' | 'dashed-line' | 'pale-surface' | 'colour-dot' | 'coloured-focus' | 'one-sided-line'

export const RULES: Record<Rule, string> = {
  'raw-color': 'Choose a color token',
  'raw-px': 'Use spacing tokens for nonzero sizes',
  'raw-ms': 'Use duration tokens',
  'dashed-line': 'Remove dashed and dotted rules',
  'pale-surface': 'Avoid tinted surfaces',
  'colour-dot': 'Use text for status',
  'coloured-focus': 'Use the focus token',
  'one-sided-line': 'Use spacing instead of one-sided borders',
}

export interface Violation {
  file: string
  line: number
  rule: Rule
  text: string
}
export interface Problem {
  rule: string
  file: string
  line: number
  message: string
  where?: string[]
  whereNote?: string
}


export type RGBA = readonly [number, number, number, number]

export function parseColor(value: string): RGBA | null {
  const s = value.trim()
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s)
  if (hex) {
    const h = hex[1].length <= 4 ? [...hex[1]].map((c) => c + c).join('') : hex[1]
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16)
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1]
  }
  const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[/,]\s*([\d.]+)(%?))?\s*\)$/i.exec(s)
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3]), fn[4] === undefined ? 1 : fn[5] ? Number(fn[4]) / 100 : Number(fn[4])]
  return null
}

function over(fg: RGBA, bg: RGBA): RGBA {
  const a = fg[3]
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1]
}

function lum(c: RGBA): number {
  const ch = (v: number) => {
    const x = v / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2])
}

function wcag(a: RGBA, b: RGBA): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const GLARE = 0.01

function lstar(c: RGBA): number {
  const y = (lum(c) + GLARE) / (1 + GLARE)
  const f = y > (6 / 29) ** 3 ? Math.cbrt(y) : y / (3 * (6 / 29) ** 2) + 4 / 29
  return 116 * f - 16
}

const chroma = (c: RGBA) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2])

function oklch(c: RGBA): { l: number; c: number } {
  const lin = (v: number) => {
    const x = v / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  }
  const [r, g, b] = [lin(c[0]), lin(c[1]), lin(c[2])]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const lab = {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  }
  return { l: lab.l, c: Math.hypot(lab.a, lab.b) }
}


type Tokens = Record<string, string>

interface Pair {
  kind: 'text' | 'surface'
  fg: string
  on: string[]
  min: number
  what: string
}

export const PAIRS: readonly Pair[] = [
  { kind: 'text', fg: 'c-ink', on: ['c-bg', 'c-panel', 'c-raised', 'c-raised-2'], min: 7, what: 'body' },
  { kind: 'text', fg: 'c-ink-2', on: ['c-bg', 'c-panel', 'c-raised', 'c-raised-2', 'c-btn-hi@c-panel'], min: 4.5, what: 'secondary' },
  { kind: 'text', fg: 'c-ink-3', on: ['c-bg', 'c-panel', 'c-raised', 'c-field@c-panel'], min: 4.5, what: 'placeholder' },
  { kind: 'text', fg: 'c-ink-4', on: ['c-bg', 'c-panel'], min: 3, what: 'ticks' },
  { kind: 'text', fg: 'c-ai', on: ['c-panel', 'c-bg'], min: 4.5, what: 'AI text' },
  { kind: 'text', fg: 'c-accent', on: ['c-panel', 'c-bg'], min: 3, what: 'accent' },
  { kind: 'text', fg: 'c-on-pri', on: ['c-pri'], min: 7, what: 'primary label' },
  { kind: 'surface', fg: 'c-field', on: ['c-bg', 'c-panel', 'c-raised'], min: 5, what: 'fields' },
  { kind: 'surface', fg: 'c-btn', on: ['c-bg', 'c-panel', 'c-raised'], min: 5, what: 'buttons' },
  { kind: 'surface', fg: 'c-ind', on: ['c-field@c-panel'], min: 6, what: 'indicator' },
  { kind: 'surface', fg: 'c-btn-hi', on: ['c-panel', 'c-raised'], min: 7, what: 'badge' },
  { kind: 'surface', fg: 'c-sel', on: ['c-bg', 'c-panel'], min: 5, what: 'selection' },
  { kind: 'surface', fg: 'c-hover', on: ['c-bg', 'c-panel'], min: 3, what: 'hover' },
  { kind: 'surface', fg: 'c-line', on: ['c-bg', 'c-panel', 'c-raised'], min: 6, what: 'separator' },
  { kind: 'surface', fg: 'c-line-2', on: ['c-panel', 'c-raised'], min: 14, what: 'switch' },
  { kind: 'surface', fg: 'c-focus', on: ['c-panel', 'c-raised'], min: 25, what: 'focus' },
  { kind: 'surface', fg: 'c-raised', on: ['c-bg'], min: 4, what: 'card' },
  { kind: 'surface', fg: 'c-well', on: ['c-panel'], min: 3, what: 'track' },
  { kind: 'surface', fg: 'c-raised-2', on: ['c-well'], min: 8, what: 'clip' },
]

export interface ContrastRow {
  theme: string
  fg: string
  on: string
  kind: Pair['kind']
  value: number
  min: number
  what: string
  ok: boolean
}

export function contrastRows(themes: Record<string, Tokens> = designTokens.themes): ContrastRow[] {
  const rows: ContrastRow[] = []
  for (const [theme, tokens] of Object.entries(themes)) {
    const tok = (name: string): RGBA => {
      const c = parseColor(tokens[name] ?? '')
      if (!c) throw new Error(`${theme} cannot parse ${name}`)
      return c
    }
    const col = (ref: string): RGBA => {
      if (ref.includes('@')) {
        const [top, base] = ref.split('@')
        return over(tok(top), col(base))
      }
      const c = tok(ref)
      return c[3] === 1 ? c : over(c, tok('c-panel'))
    }
    for (const pair of PAIRS) {
      for (const on of pair.on) {
        const back = col(on)
        const front = over(tok(pair.fg), back)
        const value = pair.kind === 'text' ? wcag(front, back) : Math.abs(lstar(front) - lstar(back))
        rows.push({ theme, fg: pair.fg, on, kind: pair.kind, value, min: pair.min, what: pair.what, ok: value >= pair.min })
      }
    }
  }
  return rows
}

export function checkContrast(themes: Record<string, Tokens> = designTokens.themes): Problem[] {
  return contrastRows(themes)
    .filter((r) => !r.ok)
    .map((r) => ({
      rule: 'contrast',
      file: 'web/src/design/tokens.ts',
      line: 0,
      message: `${r.theme}: ${r.fg} on ${r.on} ${r.kind === 'text' ? 'contrast ratio' : 'L* difference'} ${r.value.toFixed(2)} below ${r.min} (${r.what})`,
    }))
}

export function checkTokens(tokens: Record<string, Tokens> = { base: designTokens.base, ...designTokens.themes }): Problem[] {
  const problems: Problem[] = []
  for (const [group, entries] of Object.entries(tokens)) {
    for (const [name, value] of Object.entries(entries)) {
      if (name.startsWith('art-')) continue
      const c = parseColor(value)
      if (/^c-.*-(?:soft|glow|tint|wash)$/.test(name)) {
        problems.push({ rule: 'pale-surface', file: 'web/src/design/tokens.ts', line: 0, message: `Avoid pale colors in ${group} / ${name}` })
      } else if (c && c[3] < 0.5 && chroma(c) > 24) {
        problems.push({ rule: 'pale-surface', file: 'web/src/design/tokens.ts', line: 0, message: `Tinted surface opacity in ${group} / ${name}` })
      }
    }
  }
  return problems
}


const NEUTRAL_NONE = /^(?:none|0(?:\.0+)?[a-z%]*)$/i
const isZeroOrNone = (value: string) => NEUTRAL_NONE.test(value.trim())

const HUE_VAR = /var\(\s*--(?:c|color)-(?:accent(?:-hi)?|ai|ok|warn|err|danger|info)(?![\w-])/
const ART_HUE_VAR = /var\(\s*--art-(?!shade|ink|paper|cream|night|glow)[\w-]+/
const SOFT_VAR = /--(?:c|color)-[\w-]*-(?:soft|glow|tint|wash)(?![\w-])/
const NAMED_HUE = '(?:accent(?:-hi)?|ai|ok|warn|err|danger|info|(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\\d{2,3})?)'
const GREY = '(?:slate|gray|zinc|neutral|stone)'

const HEX = /(?<![\w&#-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g
const COLOR_FN = /\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g

const stripOpaque = (v: string) => v.replace(/url\([^)]*\)/g, ' ').replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, ' ')

function rawColors(value: string): string[] {
  const v = stripOpaque(value)
  const found = [...v.matchAll(HEX)].map((m) => m[0])
  for (const m of v.matchAll(COLOR_FN)) if (!m[1].includes('var(')) found.push(m[0])
  return found
}

function rawUnits(value: string, unit: 'px' | 'ms|s'): string[] {
  const re = new RegExp(`(?<![\\w.#-])(-?\\d*\\.?\\d+)(${unit})(?![\\w-])`, 'g')
  return [...stripOpaque(value).matchAll(re)].filter((m) => Number(m[1]) !== 0).map((m) => m[0])
}

function isPaleColor(color: string): boolean {
  const c = parseColor(color)
  if (!c) return false
  if (c[3] < 0.5) return chroma(c) > 24
  const { l, c: ch } = oklch(over(c, [255, 255, 255, 1]))
  return c[3] >= 0.99 && l >= 0.9 && ch >= 0.015
}

function isColourful(color: string): boolean {
  const c = parseColor(color)
  return c ? chroma(c) > 24 : false
}

function isSmallSize(value: string): boolean {
  const v = value.trim()
  if (/^var\(\s*--(?:sz-dot|sz-tag-dot|sp-1|sp-2|sp-3)\s*\)$/.test(v)) return true
  const m = /^(\d*\.?\d+)px$/.exec(v)
  return Boolean(m && Number(m[1]) > 0 && Number(m[1]) <= 12)
}

function oneSidedInset(value: string): boolean {
  const shadows: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of value) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      shadows.push(cur)
      cur = ''
    } else cur += ch
  }
  shadows.push(cur)
  for (const shadow of shadows) {
    if (!/(?:^|\s)inset(?:\s|$)/.test(shadow)) continue
    const parts: string[] = []
    let d = 0
    let part = ''
    for (const ch of shadow.replace(/(?:^|\s)inset(?=\s|$)/, ' ')) {
      if (ch === '(') d++
      if (ch === ')') d--
      if (/\s/.test(ch) && d === 0) {
        if (part) parts.push(part)
        part = ''
      } else part += ch
    }
    if (part) parts.push(part)
    const lengths = parts.filter((p) => !/^(?:#|rgba?\(|hsla?\(|oklch\(|var\(\s*--(?:c|color|art)-)/i.test(p))
    const [x, y] = lengths
    if (lengths.length >= 3 && ((x !== undefined && !isZeroOrNone(x)) || (y !== undefined && !isZeroOrNone(y)))) return true
  }
  return false
}

const SIDE_PROP = /^border-(?:left|right|top|bottom|inline-start|inline-end|block-start|block-end|inline|block)(?:-width|-color|-style)?$/
const SIDE_PROP_CAMEL = /^border(?:Left|Right|Top|Bottom|InlineStart|InlineEnd|BlockStart|BlockEnd|Inline|Block)(?:Width|Color|Style)?$/
const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)

function hasDashed(text: string): boolean {
  if (/(?<![\w])(?:dashed|dotted)(?![\w])/.test(text)) return true
  for (const m of text.matchAll(/stroke-dasharray\s*:\s*([^;"'}]*)/g)) if (!isZeroOrNone(m[1])) return true
  return false
}

function checkDeclaration(prop: string, value: string, focus: boolean): Rule[] {
  const rules = new Set<Rule>()
  const p = prop.trim().toLowerCase()
  const v = value.trim()
  const text = stripOpaque(v)
  if (rawColors(v).length) rules.add('raw-color')
  if (rawUnits(v, 'px').length) rules.add('raw-px')
  if (rawUnits(v, 'ms|s').length) rules.add('raw-ms')
  if (/(?<![\w])(?:dashed|dotted)(?![\w])/.test(text) || (p === 'stroke-dasharray' && !isZeroOrNone(v))) rules.add('dashed-line')
  const isBackground = p === 'background' || p === 'background-color' || p === 'background-image'
  if (SOFT_VAR.test(p) || SOFT_VAR.test(v)) rules.add('pale-surface')
  else if (isBackground || (p.startsWith('--') && !p.startsWith('--art-'))) {
    const literals = [...[...text.matchAll(HEX)].map((m) => m[0]), ...[...text.matchAll(COLOR_FN)].map((m) => m[0])]
    if (literals.some((l) => (isBackground ? isPaleColor(l) : (parseColor(l)?.[3] ?? 1) < 0.5 && isColourful(l)))) rules.add('pale-surface')
    if (isBackground && /color-mix\(/.test(text) && HUE_VAR.test(text)) {
      const share = /var\(\s*--[\w-]+\s*\)\s+(\d+(?:\.\d+)?)%/.exec(text)
      if (/\btransparent\b/.test(text) || (share && Number(share[1]) < 50)) rules.add('pale-surface')
    }
  }
  if (SIDE_PROP.test(p) && !isZeroOrNone(v)) rules.add('one-sided-line')
  if (p === 'box-shadow' && oneSidedInset(v)) rules.add('one-sided-line')
  if (focus && (HUE_VAR.test(text) || ART_HUE_VAR.test(text) || rawColors(v).some(isColourful))) rules.add('coloured-focus')
  return [...rules]
}


function splitVariants(token: string): { variants: string[]; util: string } {
  const parts: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of token) {
    if (ch === '[' || ch === '(') depth++
    if (ch === ']' || ch === ')') depth--
    if (ch === ':' && depth === 0) {
      parts.push(cur)
      cur = ''
    } else cur += ch
  }
  return { variants: parts, util: cur }
}

const PALETTE_COLOR = new RegExp(`^(?:bg|text|border|ring|ring-offset|outline|fill|stroke|from|via|to|divide|decoration|shadow|accent|caret|placeholder)-(?:white|black|(?:${GREY}|(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose))-\\d{2,3})(?:/[\\d.]+)?$`)
const FOCUS_COLOR = new RegExp(`^(?:border|ring|ring-offset|outline|shadow|decoration|caret|accent)-${NAMED_HUE}(?:/[\\d.]+)?$`)
const SURFACE_UTIL = /^(?:bg|from|via|to)$/
const PALE_OPACITY = new RegExp(`^(?:bg|from|via|to)-${NAMED_HUE}/(?:(\\d+)|\\[([\\d.]+)(%?)\\])$`)

function opacityPercent(m: RegExpExecArray): number {
  if (m[1] !== undefined) return Number(m[1])
  const n = Number(m[2])
  return m[3] || n > 1 ? n : n * 100
}
const PALE_SHADE = /^(?:bg|from|via|to)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200)(?:\/[\d.]+)?$/
const SIDE_BORDER = /^border-(?:[lrtbse]|x|y)(?:-(\d+))?$/
const SIDE_DIVIDE = /^divide-(?:x|y)(?:-(\d+))?$/

function checkClass(token: string): Rule[] {
  const rules = new Set<Rule>()
  const { variants, util: raw } = splitVariants(token)
  const focus = variants.some((v) => /^(?:focus|focus-visible|focus-within)$/.test(v))
  const util = raw.replace(/^!|!$/g, '').replace(/^-/, '')
  const prop = /^\[([\w-]+):(.+)\]$/.exec(util)
  if (prop) return checkDeclaration(prop[1], prop[2].replace(/_/g, ' '), focus)
  const arb = /^(.+?)-\[(.+)\]$/.exec(util)
  if (arb) {
    const [, utility, inner] = arb
    const value = inner.replace(/_/g, ' ').replace(/^(?:color|length|percentage|url|image|position|size|number):/, '')
    if (rawColors(value).length) rules.add('raw-color')
    if (rawUnits(value, 'px').length) rules.add('raw-px')
    if (rawUnits(value, 'ms|s').length) rules.add('raw-ms')
    if (SURFACE_UTIL.test(utility) && rawColors(value).some(isPaleColor)) rules.add('pale-surface')
    if (utility === 'shadow' && oneSidedInset(value)) rules.add('one-sided-line')
    if (/^border-(?:[lrtbse]|x|y)$/.test(utility) && !isZeroOrNone(value)) rules.add('one-sided-line')
    if (focus && /^(?:border|ring|ring-offset|outline|shadow|decoration|caret|accent)$/.test(utility) && (HUE_VAR.test(value) || ART_HUE_VAR.test(value) || rawColors(value).some(isColourful))) rules.add('coloured-focus')
    return [...rules]
  }
  if (PALETTE_COLOR.test(util)) rules.add('raw-color')
  if (/^(?:duration|delay)-\d+$/.test(util)) rules.add('raw-ms')
  const side = SIDE_BORDER.exec(util) ?? SIDE_DIVIDE.exec(util)
  if (side && side[1] !== '0') rules.add('one-sided-line')
  if (focus && FOCUS_COLOR.test(util)) rules.add('coloured-focus')
  const opacity = PALE_OPACITY.exec(util)
  if (opacity && opacityPercent(opacity) < 50) rules.add('pale-surface')
  if (PALE_SHADE.test(util)) rules.add('pale-surface')
  const segments = util.replace(/\/[\d.]+$/, '').split('-')
  if (segments.length >= 3 && segments[1] !== 'art' && /^(?:soft|glow|tint|wash)$/.test(segments[segments.length - 1]) && /^(?:bg|from|via|to|border|ring|outline|fill|stroke|text)$/.test(segments[0])) rules.add('pale-surface')
  return [...rules]
}

function colourDotInClasses(tokens: string[], styledColour = false): boolean {
  const utils = new Set(tokens.map((t) => splitVariants(t).util.replace(/^!|!$/g, '')))
  const sizeOf = (u: string): number | null => {
    const m = /^(?:h|w|size)-(?:(\d+(?:\.\d+)?)|px|\[(\d*\.?\d+)px\]|\[var\(--(?:sz-dot|sz-tag-dot|sp-1|sp-2|sp-3)\)\])$/.exec(u)
    if (!m) return null
    if (m[1] !== undefined) return Number(m[1]) * 4
    if (m[2] !== undefined) return Number(m[2])
    return /^(?:h|w|size)-px$/.test(u) ? 1 : 0
  }
  const sizes = (axis: 'h' | 'w') => [...utils].filter((u) => u.startsWith(`${axis}-`) || u.startsWith('size-')).map(sizeOf)
  const small = (axis: 'h' | 'w') => {
    const found = sizes(axis).filter((s): s is number => s !== null)
    return found.length > 0 && found.every((s) => s <= 12)
  }
  const round = [...utils].some((u) => /^rounded-(?:full|\[(?:50%|100%|9999px|999px)\])$/.test(u))
  const hue = [...utils].some((u) => {
    const bg = /^bg-(.+?)(?:\/[\d.]+)?$/.exec(u)
    if (!bg) return false
    const name = bg[1]
    if (new RegExp(`^${NAMED_HUE}$`).test(name)) return true
    const arb = /^\[(.+)\]$/.exec(name)
    return Boolean(arb && (HUE_VAR.test(arb[1].replace(/_/g, ' ')) || rawColors(arb[1].replace(/_/g, ' ')).some(isColourful)))
  })
  return round && (hue || styledColour) && small('h') && small('w')
}

function classTokens(text: string): { token: string; offset: number }[] {
  const out: { token: string; offset: number }[] = []
  let depth = 0
  let start = -1
  for (let i = 0; i <= text.length; i++) {
    const ch = i < text.length ? text[i] : ' '
    if (ch === '[' || ch === '(') depth++
    if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1)
    if (/\s/.test(ch) && depth === 0) {
      if (start !== -1) out.push({ token: text.slice(start, i), offset: start })
      start = -1
    } else if (start === -1) start = i
  }
  return out
}

function checkCssText(text: string): Rule[] {
  const rules = new Set<Rule>()
  const plain = text.replace(/\[[^\]]*\]/g, ' ')
  if (rawColors(plain).length) rules.add('raw-color')
  if (rawUnits(plain, 'px').length) rules.add('raw-px')
  if (rawUnits(plain, 'ms|s').length) rules.add('raw-ms')
  if (hasDashed(plain)) rules.add('dashed-line')
  for (const m of plain.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)) {
    if (SIDE_PROP.test(m[1].toLowerCase()) && !isZeroOrNone(m[2])) rules.add('one-sided-line')
    if (m[1].toLowerCase() === 'box-shadow' && oneSidedInset(m[2])) rules.add('one-sided-line')
  }
  if (/\binset\b/.test(plain) && oneSidedInset(plain)) rules.add('one-sided-line')
  return [...rules]
}

/* ==================== CSS ==================== */

interface CssHandlers {
  declaration(prop: string, value: string, line: number, scope: { focus: boolean }): void
  apply(value: string, line: number, scope: { focus: boolean }): void
  end(block: { selector: string; decls: { prop: string; value: string; line: number }[] }): void
}

function walkCss(text: string, on: CssHandlers): void {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const stack: { selector: string; focus: boolean; decls: { prop: string; value: string; line: number }[] }[] = []
  let buf = ''
  let bufLine = 1
  let line = 1
  let paren = 0
  let quote = ''
  const scope = () => ({ focus: stack.some((b) => b.focus) })
  const statement = () => {
    const s = buf.trim()
    buf = ''
    if (!s) return
    if (s.startsWith('@apply')) return on.apply(s.slice('@apply'.length), bufLine, scope())
    if (s.startsWith('@')) return
    const at = s.indexOf(':')
    if (at === -1) return
    const prop = s.slice(0, at).trim()
    if (!/^[\w-]+$/.test(prop)) return
    const value = s.slice(at + 1).trim()
    stack[stack.length - 1]?.decls.push({ prop, value, line: bufLine })
    on.declaration(prop, value, bufLine, scope())
  }
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]
    if (ch === '\n') line++
    if (!buf.trim() && !/\s/.test(ch)) bufLine = line
    if (quote) {
      buf += ch
      if (ch === '\\') buf += code[++i] ?? ''
      else if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    else if (ch === '(') paren++
    else if (ch === ')') paren = Math.max(0, paren - 1)
    if (paren === 0 && ch === ';') statement()
    else if (paren === 0 && ch === '{') {
      const selector = buf.trim()
      buf = ''
      stack.push({ selector, focus: /:focus(?:-visible|-within)?(?![\w-])/.test(selector), decls: [] })
    } else if (paren === 0 && ch === '}') {
      statement()
      const block = stack.pop()
      if (block) on.end(block)
    } else buf += ch
  }
}

function cssBlockIsColourDot(decls: { prop: string; value: string }[]): boolean {
  const get = (...names: string[]) => decls.filter((d) => names.includes(d.prop.toLowerCase())).map((d) => d.value.trim())
  const round = get('border-radius').some((v) => /^(?:50%|100%|9999px|999px|var\(\s*--r-pill\s*\))$/.test(v))
  if (!round) return false
  const w = get('width', 'inline-size')
  const h = get('height', 'block-size')
  if (!w.length || !h.length || !w.every(isSmallSize) || !h.every(isSmallSize)) return false
  return get('background', 'background-color').some((v) => HUE_VAR.test(v) || rawColors(v).some(isColourful))
}

function scanCss(name: string, text: string): Violation[] {
  const out: Violation[] = []
  const add = (rule: Rule, line: number, snippet: string) => out.push({ file: name, line, rule, text: snippet.replace(/\s+/g, ' ').trim().slice(0, 80) })
  walkCss(text, {
    declaration(prop, value, line, scope) {
      for (const rule of checkDeclaration(prop, value, scope.focus)) add(rule, line, `${prop}: ${value}`)
    },
    apply(value, line, scope) {
      for (const rule of checkCssText(value)) add(rule, line, `@apply ${value}`)
      for (const { token } of classTokens(value)) for (const rule of checkClass(focusPrefixed(token, scope.focus))) add(rule, line, token)
      const tokens = classTokens(value).map((t) => t.token)
      if (colourDotInClasses(tokens)) add('colour-dot', line, `@apply ${value}`)
    },
    end(block) {
      if (cssBlockIsColourDot(block.decls)) add('colour-dot', block.decls[0]?.line ?? 0, block.selector)
    },
  })
  return out
}

const focusPrefixed = (token: string, focus: boolean) => (focus ? `focus:${token}` : token)

/* ==================== TypeScript / TSX ==================== */

const PX_PROPS = new Set([
  'width', 'height', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight', 'top', 'left', 'right', 'bottom', 'inset',
  'margin', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'gap', 'rowGap', 'columnGap', 'fontSize', 'borderRadius', 'borderWidth', 'letterSpacing', 'flexBasis', 'outlineOffset', 'textIndent',
])

const propName = (name: ts.PropertyName | ts.Node): string | null => {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text
  return null
}

function isZeroValue(node: ts.Expression): boolean {
  if (ts.isNumericLiteral(node)) return Number(node.text) === 0
  if (ts.isStringLiteralLike(node)) return isZeroOrNone(node.text)
  return node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.FalseKeyword || (ts.isIdentifier(node) && node.text === 'undefined')
}

const insideConsole = (node: ts.Node): boolean => {
  for (let cur: ts.Node | undefined = node.parent; cur; cur = cur.parent) {
    if (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression) && cur.expression.expression.getText() === 'console') return true
  }
  return false
}
const insideType = (node: ts.Node): boolean => {
  for (let cur: ts.Node | undefined = node.parent; cur; cur = cur.parent) if (ts.isLiteralTypeNode(cur)) return true
  return false
}
const insideModuleSpecifier = (node: ts.Node): boolean => Boolean(node.parent && (ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent)))

function scanTs(name: string, text: string): Violation[] {
  const kind = name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.ESNext, true, kind)
  const out: Violation[] = []
  const lineOf = (pos: number) => ts.getLineAndCharacterOfPosition(source, pos).line + 1
  const add = (rule: Rule, node: ts.Node, snippet: string) =>
    out.push({ file: name, line: lineOf(node.getStart()), rule, text: snippet.replace(/\s+/g, ' ').trim().slice(0, 80) })

  const scanString = (node: ts.Node, value: string) => {
    if (insideModuleSpecifier(node) || insideType(node) || insideConsole(node)) return
    if (/^(?:data|blob|https?):/.test(value)) return
    for (const rule of checkCssText(value)) add(rule, node, value)
    for (const { token } of classTokens(value)) for (const rule of checkClass(token)) add(rule, node, token)
  }

  const classNameLiterals = (node: ts.Node): string[] => {
    const found: string[] = []
    const walk = (n: ts.Node) => {
      if (ts.isStringLiteralLike(n)) found.push(n.text)
      else if (ts.isTemplateExpression(n)) found.push(n.head.text, ...n.templateSpans.map((s) => s.literal.text))
      ts.forEachChild(n, walk)
    }
    walk(node)
    return found
  }

  const checkSideProp = (node: ts.Node, nameText: string, value: ts.Expression) => {
    if ((SIDE_PROP_CAMEL.test(nameText) || SIDE_PROP.test(nameText)) && !isZeroValue(value)) add('one-sided-line', node, `${nameText}: ${value.getText()}`)
    if (/^(?:strokeDasharray|stroke-dasharray)$/.test(nameText) && !isZeroValue(value)) add('dashed-line', node, `${nameText}: ${value.getText()}`)
  }

  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node)) scanString(node, node.text)
    else if (ts.isTemplateExpression(node)) {
      scanString(node.head, node.head.text)
      for (const span of node.templateSpans) scanString(span.literal, span.literal.text)
    }

    if (ts.isPropertyAssignment(node)) {
      const key = propName(node.name)
      if (key) checkSideProp(node, key, node.initializer)
    }
    // el.style.borderLeft = '…'
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left)) {
      checkSideProp(node, node.left.name.text, node.right)
    }
    if (ts.isCallExpression(node)) {
      const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : ts.isIdentifier(node.expression) ? node.expression.text : ''
      // style.setProperty('border-left', '…')
      if (callee === 'setProperty' && node.arguments.length >= 2 && ts.isStringLiteralLike(node.arguments[0])) checkSideProp(node, node.arguments[0].text, node.arguments[1])
      if (callee === 'setLineDash') {
        const arg = node.arguments[0]
        if (arg && ts.isArrayLiteralExpression(arg) && arg.elements.some((e) => !isZeroValue(e as ts.Expression))) add('dashed-line', node, node.getText())
      }
    }
    if (ts.isJsxAttribute(node)) {
      const attr = jsxAttrName(node)
      const value = jsxAttrValue(node)
      if (value && (attr === 'strokeDasharray' || attr === 'stroke-dasharray') && !isZeroValue(value as ts.Expression)) add('dashed-line', node, node.getText())
      if (attr === 'style' && value && ts.isObjectLiteralExpression(value)) {
        for (const prop of value.properties) {
          if (!ts.isPropertyAssignment(prop)) continue
          const key = propName(prop.name)
          const v = prop.initializer
          const num = ts.isNumericLiteral(v) ? Number(v.text) : ts.isPrefixUnaryExpression(v) && ts.isNumericLiteral(v.operand) ? Number(v.operand.text) : null
          if (key && PX_PROPS.has(key) && num !== null && num !== 0) add('raw-px', prop, prop.getText())
        }
      }
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attrs = node.attributes.properties.filter(ts.isJsxAttribute)
      const cls = attrs.find((a) => ['className', 'class'].includes(jsxAttrName(a)))
      const style = attrs.find((a) => jsxAttrName(a) === 'style')
      const clsValue = cls && jsxAttrValue(cls)
      const styleValue = style && jsxAttrValue(style)
      const styledColour = Boolean(
        styleValue &&
          ts.isObjectLiteralExpression(styleValue) &&
          styleValue.properties.some((p) => {
            if (!ts.isPropertyAssignment(p) || !['background', 'backgroundColor'].includes(propName(p.name) ?? '')) return false
            const v = p.initializer
            return ts.isStringLiteralLike(v) ? HUE_VAR.test(v.text) || rawColors(v.text).some(isColourful) : true
          }),
      )
      if (clsValue && colourDotInClasses(classNameLiterals(clsValue).flatMap((s) => classTokens(s).map((t) => t.token)), styledColour)) add('colour-dot', node, node.getText().slice(0, 80))
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return out
}

const jsxAttrName = (attr: ts.JsxAttribute): string => (ts.isIdentifier(attr.name) ? attr.name.text : attr.name.name.text)
const jsxAttrValue = (attr: ts.JsxAttribute): ts.Node | undefined => {
  const init = attr.initializer
  return init && ts.isJsxExpression(init) ? init.expression : init
}



const IGNORE_MARK = /design-ignore\b\s*:?\s*(.*?)\s*(?:\*\/)?\s*$/


function readIgnores(name: string, text: string): { ignored: (line: number) => boolean; problems: Problem[] } {
  const problems: Problem[] = []
  const marks = new Set<number>()
  const lines = text.split('\n')
  lines.forEach((body, index) => {
    const at = body.indexOf('design-ignore')
    if (at === -1 || !/\/\/|\/\*|^\s*\*/.test(body.slice(0, at))) return
    const line = index + 1
    if (!(IGNORE_MARK.exec(body.slice(at))?.[1] ?? '').trim()) {
      problems.push({ rule: 'ignore-reason', file: name, line, message: 'design-ignore requires a reason' })
    }
    marks.add(line)
  })
  const onlyComment = (line: number) => /^\s*(\/\/|\/\*|\*)/.test(lines[line - 1] ?? '')
  return { ignored: (line) => marks.has(line) || (marks.has(line - 1) && onlyComment(line - 1)), problems }
}

export function scanFile(name: string, text: string): { violations: Violation[]; problems: Problem[] } {
  const { ignored, problems } = readIgnores(name, text)
  const found = name.endsWith('.css') ? scanCss(name, text) : scanTs(name, text)
  return { violations: found.filter((v) => !ignored(v.line)), problems }
}


export function checkViolations(items: Violation[]): Problem[] {
  const groups = new Map<string, Violation[]>()
  for (const it of items) {
    const key = `${it.file}\u0000${it.rule}`
    groups.set(key, [...(groups.get(key) ?? []), it])
  }
  return [...groups.keys()].sort().map((key) => {
    const mine = groups.get(key) ?? []
    const { file, rule } = mine[0]
    const shown = mine.slice(0, 20)
    return {
      rule,
      file,
      line: shown[0]?.line ?? 0,
      message: `${RULES[rule]} (${mine.length})`,
      where: shown.map((it) => `${it.file}:${it.line}  ${it.text}`),
      whereNote: mine.length > shown.length ? 'First examples' : '',
    }
  })
}


function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (EXT.has(path.extname(name))) out.push(p)
  }
  return out
}

export function listFiles(root = ROOT): string[] {
  return SCAN_DIRS.flatMap((d) => walk(path.join(root, d)))
    .map((p) => path.relative(root, p).split(path.sep).join('/'))
    .filter((name) => !EXCLUDE.some((re) => re.test(name)))
    .sort()
}

export interface LintResult {
  problems: Problem[]
  violations: Violation[]
}

export function scanRepo(root = ROOT): { violations: Violation[]; problems: Problem[] } {
  const violations: Violation[] = []
  const problems: Problem[] = []
  for (const name of listFiles(root)) {
    const found = scanFile(name, readFileSync(path.join(root, name), 'utf8'))
    violations.push(...found.violations)
    problems.push(...found.problems)
  }
  return { violations, problems }
}

export function lintRepo({ root = ROOT }: { root?: string } = {}): LintResult {
  const { violations, problems } = scanRepo(root)
  problems.push(...checkViolations(violations))
  try {
    problems.push(...checkContrast(), ...checkTokens())
  } catch (error) {
    problems.push({ rule: 'contrast', file: 'web/src/design/tokens.ts', line: 0, message: error instanceof Error ? error.message : String(error) })
  }
  return { problems, violations }
}


export function report(result: LintResult, log: (s: string) => void = console.log): number {
  const { problems } = result
  for (const p of problems) {
    log(`${p.file}${p.line ? ':' + p.line : ''}  [${p.rule}]  ${p.message}`)
    if (p.whereNote) log(`    ${p.whereNote}:`)
    for (const w of p.where ?? []) log(`    ${w}`)
  }
  log(problems.length ? `${problems.length} problems` : 'No problems')
  return problems.length ? 1 : 0
}

export function reportContrast(rows: ContrastRow[], log: (s: string) => void = console.log): void {
  for (const r of rows) log(`${r.ok ? 'ok' : 'NG'} ${r.theme.padEnd(5)} ${r.fg.padEnd(10)} on ${r.on.padEnd(18)} ${r.value.toFixed(2).padStart(6)} (>= ${r.min}) ${r.what}`)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const argv = process.argv.slice(2)
  if (argv.includes('--contrast')) reportContrast(contrastRows())
  process.exit(report(lintRepo()))
}
