import { afterAll, describe, expect, it } from 'vitest'
import {
  PAIRS,
  RULES,
  checkContrast,
  checkTokens,
  contrastRows,
  lintRepo,
  listFiles,
  parseColor,
  report,
  checkViolations,
  scanFile,
  type Rule,
} from './lint-design'
import { designTokens } from '../web/src/design/tokens.ts'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const rulesOf = (name: string, text: string): Rule[] => [...new Set(scanFile(name, text).violations.map((v) => v.rule))].sort()
const css = (body: string) => rulesOf('web/src/a.css', body)
const tsx = (body: string) => rulesOf('web/src/A.tsx', `export const A = () => (${body})\n`)

const roots: string[] = []
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})
function tmpRoot(files: Record<string, string>): { root: string; write: (name: string, text: string) => void } {
  const root = mkdtempSync(path.join(tmpdir(), 'lint-design-'))
  roots.push(root)
  const write = (name: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    writeFileSync(path.join(root, name), text)
  }
  for (const [name, text] of Object.entries(files)) write(name, text)
  return { root, write }
}

describe("repository", () => {
  it("passes design checks", () => {
    const { problems } = lintRepo()
    expect(problems.map((p) => `${p.file}:${p.line} [${p.rule}] ${p.message}`)).toEqual([])
  })

  it("excludes tokens, generated files, dictionaries and tests", () => {
    const files = listFiles()
    expect(files.some((f) => f.startsWith('web/src/design/'))).toBe(false)
    expect(files.some((f) => f.startsWith('web/src/i18n/locales/'))).toBe(false)
    expect(files.some((f) => /\.test\.tsx?$/.test(f))).toBe(false)
    expect(files).toContain('web/src/index.css')
  })
})

describe("token contrast", () => {
  it("checks 19 rules in both themes", () => {
    expect(PAIRS).toHaveLength(19)
    const rows = contrastRows()
    expect(new Set(rows.map((r) => r.theme))).toEqual(new Set(['dark', 'light']))
    expect(rows.length).toBeGreaterThan(80)
    expect(rows.filter((r) => !r.ok)).toEqual([])
    expect(checkContrast()).toEqual([])
  })

  it("reports inadequate text contrast", () => {
    const dark = { ...designTokens.themes.dark, 'c-ink-3': '#4a4a4f' }
    const problems = checkContrast({ ...designTokens.themes, dark })
    expect(problems.length).toBeGreaterThan(0)
    expect(problems[0].rule).toBe('contrast')
    expect(problems[0].message).toMatch(/dark: c-ink-3 on c-bg contrast ratio [\d.]+ below 4\.5/)
  })

  it("checks light surface separation", () => {
    const light = { ...designTokens.themes.light, 'c-raised': '#efeff1' }
    const messages = checkContrast({ ...designTokens.themes, light }).map((p) => p.message)
    expect(messages.some((m) => m.includes('light: c-raised on c-bg L* difference'))).toBe(true)
  })

  it("names unreadable colors", () => {
    const dark = { ...designTokens.themes.dark, 'c-ink': 'white' }
    expect(() => checkContrast({ ...designTokens.themes, dark })).toThrow(/dark cannot parse c-ink/)
  })

  it("color parsing", () => {
    expect(parseColor('#fff')).toEqual([255, 255, 255, 1])
    expect(parseColor('#11223380')?.[3]).toBeCloseTo(0.5, 1)
    expect(parseColor('rgb(255 255 255 / .45)')).toEqual([255, 255, 255, 0.45])
    expect(parseColor('rgba(1, 2, 3, 0.5)')).toEqual([1, 2, 3, 0.5])
    expect(parseColor('var(--x)')).toBeNull()
  })

  it("rejects soft surfaces outside artwork", () => {
    expect(checkTokens()).toEqual([])
    expect(checkTokens({ dark: { 'c-accent-soft': '#112233' } })[0].message).toContain('c-accent-soft')
    expect(checkTokens({ dark: { 'c-tint': 'rgb(93 110 243 / .12)' } })[0].message).toContain('opacity')
    expect(checkTokens({ base: { 'art-glow': 'rgb(236 242 255 / .5)', 'art-shade': 'rgb(0 0 0 / .26)', 'art-wash': 'rgb(255 0 0 / .1)' } })).toEqual([])
    expect(checkTokens({ dark: { 'c-line': 'rgb(255 255 255 / .12)' } })).toEqual([])
  })
})

type Sample = [string, string, Rule[]]

const CSS_BROKEN: Sample[] = [
  ['border-left: 2px', '.a { border-left: 2px solid var(--c-line); }', ['one-sided-line', 'raw-px']],
  ['border-lefttoken', '.a { border-left: var(--sz-hair) solid var(--c-line); }', ['one-sided-line']],
  ['border-right-width', '.a { border-right-width: var(--sz-line); }', ['one-sided-line']],
  ['border-inline-start', '.a { border-inline-start: var(--sz-hair) solid var(--c-line); }', ['one-sided-line']],
  ['border-bottom', '.a { border-bottom: 1px solid var(--c-line); }', ['one-sided-line', 'raw-px']],
  ['inset 3px 0 0', '.a { box-shadow: inset 3px 0 0 var(--c-line); }', ['one-sided-line', 'raw-px']],
  ['inset 0 -2px 0', '.a { box-shadow: inset 0 -2px 0 var(--c-line); }', ['one-sided-line', 'raw-px']],
  ['inset', '.a { box-shadow: 0 0 0 1px var(--c-line), inset var(--sz-line) 0 0 var(--c-line); }', ['one-sided-line']],
  ['dashed', '.a { border: var(--sz-hair) dashed var(--c-line); }', ['dashed-line']],
  ['dotted', '.a { outline: var(--sz-hair) dotted var(--c-line); }', ['dashed-line']],
  ['stroke-dasharray', '.a { stroke-dasharray: 4 2; }', ['dashed-line']],
  ['literal #hex', '.a { color: #123456; }', ['raw-color']],
  ['literal rgb()', '.a { color: rgb(1 2 3 / .5); }', ['raw-color']],
  ['literal px', '.a { padding: 12px; }', ['raw-px']],
  ['literal ms', '.a { transition: opacity 200ms; }', ['raw-ms']],
  ['literal s', '.a { animation-duration: 1.5s; }', ['raw-ms']],
  ['-soft token', '.a { background: var(--c-accent-soft); }', ['pale-surface']],
  ['.a { background: rgb(93 110 243 / .12); }', '.a { background: rgb(93 110 243 / .12); }', ['pale-surface', 'raw-color']],
  ['.a { background-color: #eef1ff; }', '.a { background-color: #eef1ff; }', ['pale-surface', 'raw-color']],
  ['color-mix', '.a { background: color-mix(in srgb, var(--c-accent) 12%, transparent); }', ['pale-surface']],
  ['.dot { width: var(--sz-dot); height: var(--sz-dot); ', '.dot { width: var(--sz-dot); height: var(--sz-dot); border-radius: var(--r-pill); background: var(--c-ok); }', ['colour-dot']],
  ['.dot { width: 6px; height: 6px; border-radius: 50%; ', '.dot { width: 6px; height: 6px; border-radius: 50%; background-color: var(--c-danger); }', ['colour-dot', 'raw-px']],
  ['outline', '.a:focus { outline: var(--sz-ring) solid var(--c-accent); }', ['coloured-focus']],
  ['box-shadow', '.a:focus-visible { box-shadow: 0 0 0 var(--sz-ring) var(--c-accent); }', ['coloured-focus']],
  ['Works', '.a:focus { outline: var(--sz-ring) solid var(--art-vermilion); }', ['coloured-focus']],
  ['@apply', '.a { @apply border-l-2 bg-surface; }', ['one-sided-line']],
  ['.a { @apply min-h-[48px] bg-[#fff] text-[15px]; }', '.a { @apply min-h-[48px] bg-[#fff] text-[15px]; }', ['raw-px', 'raw-color']],
  ['@apply', '.a { @apply bg-accent/10; }', ['pale-surface']],
  ['@apply', '.a { @apply focus:border-accent; }', ['coloured-focus']],
  ['@apply  focus', '.a:focus { @apply ring-2 ring-accent; }', ['coloured-focus']],
]

const TSX_BROKEN: Sample[] = [
  ['border-l', '<div className="border-l-2 border-line" />', ['one-sided-line']],
  ['<div className="border-l-[3px]" />', '<div className="border-l-[3px]" />', ['one-sided-line', 'raw-px']],
  ['border-b', '<div className="border-b border-line" />', ['one-sided-line']],
  ['divide-y', '<ul className="divide-y divide-line" />', ['one-sided-line']],
  ['<div className="shadow-[inset_3px_0_0_var(--c-accent', '<div className="shadow-[inset_3px_0_0_var(--c-accent)]" />', ['one-sided-line', 'raw-px']],
  ['border-left', '<div className="[border-left:2px_solid_var(--c-line)]" />', ['one-sided-line']],
  ['border-dashed', '<div className="border border-dashed border-line" />', ['dashed-line']],
  ['border-dotted', '<div className="border-dotted" />', ['dashed-line']],
  ['text-[15px]', '<p className="text-[15px]" />', ['raw-px']],
  ['bg-[#fff]', '<p className="bg-[#fff]" />', ['raw-color']],
  ['Tailwind', '<p className="text-blue-500" />', ['raw-color']],
  ['duration-200', '<p className="transition-colors duration-200" />', ['raw-ms']],
  ['bg-accent/10', '<p className="bg-accent/10" />', ['pale-surface']],
  ['bg-accent/[0.04]', '<p className="bg-accent/[0.04]" />', ['pale-surface']],
  ['bg-accent-soft', '<p className="bg-accent-soft" />', ['pale-surface']],
  ['bg-[#eef1ff]', '<p className="bg-[#eef1ff]" />', ['pale-surface', 'raw-color']],
  ['bg-blue-100', '<p className="bg-blue-100" />', ['pale-surface', 'raw-color']],
  ['focus:ring-accent', '<input className="focus:ring-2 focus:ring-accent" />', ['coloured-focus']],
  ['focus:border-accent', '<input className="border border-line focus:border-accent" />', ['coloured-focus']],
  ['<span className="h-2 w-2 rounded-full bg-ok" />', '<span className="h-2 w-2 rounded-full bg-ok" />', ['colour-dot']],
  ['<span className="h-[6px] w-[6px] rounded-full bg-acc', '<span className="h-[6px] w-[6px] rounded-full bg-accent" />', ['colour-dot', 'raw-px']],
  ['style', '<span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />', ['colour-dot']],
  ['inline borderLeft', "<div style={{ borderLeft: '2px solid var(--c-line)' }} />", ['one-sided-line', 'raw-px']],
  ['inline borderBottom template', "<div style={{ borderBottom: `1px solid ${c}` }} />", ['one-sided-line', 'raw-px']],
  ['style  px', '<div style={{ width: 12 }} />', ['raw-px']],
  ['style', "<div style={{ color: '#123456' }} />", ['raw-color']],
  ['inline inset shadow', "<div style={{ boxShadow: 'inset 3px 0 0 var(--c-line)' }} />", ['one-sided-line', 'raw-px']],
  ['strokeDasharray', '<circle strokeDasharray="4 2" />', ['dashed-line']],
  ['strokeDasharray', '<circle strokeDasharray={`${a} ${b}`} />', ['dashed-line']],
]

const SCRIPT_BROKEN: Sample[] = [
  ['setLineDash', 'export const draw = (ctx: CanvasRenderingContext2D) => ctx.setLineDash([4, 2])\n', ['dashed-line']],
  ['el.style.borderLeft', "export const f = (el: HTMLElement) => { el.style.borderLeft = 'var(--sz-hair) solid var(--c-line)' }\n", ['one-sided-line']],
  ['style.setProperty', "export const f = (el: HTMLElement) => el.style.setProperty('border-left', 'var(--sz-hair) solid var(--c-line)')\n", ['one-sided-line']],
  ['el.style.strokeDasharray', "export const f = (el: SVGElement) => { el.style.strokeDasharray = '4 2' }\n", ['dashed-line']],
]

const sorted = (rules: Rule[]) => [...rules].sort()

describe("invalid CSS", () => {
  it.each(CSS_BROKEN)('%s', (_name, text, rules) => {
    expect(css(text)).toEqual(expect.arrayContaining(sorted(rules)))
  })
})

describe("invalid TSX", () => {
  it.each(TSX_BROKEN)('%s', (_name, text, rules) => {
    expect(tsx(text)).toEqual(expect.arrayContaining(sorted(rules)))
  })
})

describe("invalid TypeScript", () => {
  it.each(SCRIPT_BROKEN)('%s', (_name, text, rules) => {
    expect(rulesOf('web/src/a.ts', text)).toEqual(expect.arrayContaining(sorted(rules)))
  })
})

describe("allows resets, tokens and artwork", () => {
  it.each([
    ['border-left: none', '.a { border-left: none; }'],
    ['border-left: 0', '.a { border-left: 0; }'],
    ['border-bottom: 0', '.a:last-child { border-bottom: 0; }'],
    ['.a { border: var(--sz-hair) solid var(--c-line); }', '.a { border: var(--sz-hair) solid var(--c-line); }'],
    ['.a { box-shadow: inset 0 0 0 var(--sz-hair) var(--c-', '.a { box-shadow: inset 0 0 0 var(--sz-hair) var(--c-line); }'],
    ['box-shadow: none', '.a { box-shadow: none; }'],
    ['stroke-dasharray: none', '.a { stroke-dasharray: none; }'],
    ['stroke-dasharray: 0', '.a { stroke-dasharray: 0; }'],
    ['.a { padding: 0; margin: 0 auto; }', '.a { padding: 0; margin: 0 auto; }'],
    ['.a { padding: var(--sp-3); color: var(--c-ink); tran', '.a { padding: var(--sp-3); color: var(--c-ink); transition: opacity var(--dur-fast); }'],
    [':focus-visible { outline: var(--sz-ring) solid var(-', ':focus-visible { outline: var(--sz-ring) solid var(--c-focus); outline-offset: var(--sp-0); }'],
    ['.a { @apply focus:outline-none focus:border-line; }', '.a { @apply focus:outline-none focus:border-line; }'],
    ['.a { background: var(--art-sky); }', '.a { background: var(--art-sky); }'],
    ['.a { background: color-mix(in srgb, var(--art-sky) 1', '.a { background: color-mix(in srgb, var(--art-sky) 12%, transparent); }'],
    ['.dot { width: var(--sz-dot); height: var(--sz-dot); ', '.dot { width: var(--sz-dot); height: var(--sz-dot); border-radius: var(--r-pill); background: var(--art-vermilion); }'],
    ['.a { --art-glow: var(--art-sky); }', '.a { --art-glow: var(--art-sky); }'],
    ['@media (max-width: var(--bp)) { .a { color: var(--c-', '@media (max-width: var(--bp)) { .a { color: var(--c-ink); } }'],
    ['/* border-left: 2px dashed #fff; */ .a { color: var(', '/* border-left: 2px dashed #fff; */ .a { color: var(--c-ink); }'],
    ['.a { background-image: url("a-1px.png"); }', '.a { background-image: url("a-1px.png"); }'],
    ['.a { color: var(--c-danger); }', '.a { color: var(--c-danger); }'],
    ['.a { width: var(--sz-avatar); height: var(--sz-avata', '.a { width: var(--sz-avatar); height: var(--sz-avatar); border-radius: var(--r-pill); background: var(--c-accent); }'],
  ])('CSS: %s', (_name, text) => {
    expect(css(text)).toEqual([])
  })

  it("ignores media query dimensions", () => {
    expect(css('@media (max-width: 639px) { .a { color: var(--c-ink); } }')).toEqual([])
  })

  it.each([
    ['<div className="border-t-0 border-l-0" />', '<div className="border-t-0 border-l-0" />'],
    ['<div className="border border-line" />', '<div className="border border-line" />'],
    ['<div className="bg-panel text-ink h-[var(--sz-btn)] ', '<div className="bg-panel text-ink h-[var(--sz-btn)] min-h-[var(--sz-btn-lg)] px-4" />'],
    ['<div className="shadow-[inset_0_0_0_var(--sz-hair)_v', '<div className="shadow-[inset_0_0_0_var(--sz-hair)_var(--c-line)]" />'],
    ['<span className="h-2 w-2 rounded-full bg-art-sky" />', '<span className="h-2 w-2 rounded-full bg-art-sky" />'],
    ['<span className="h-2 w-2 rounded-full bg-ink" />', '<span className="h-2 w-2 rounded-full bg-ink" />'],
    ['<span className="h-8 w-8 rounded-full bg-accent" />', '<span className="h-8 w-8 rounded-full bg-accent" />'],
    ['<input className="focus:border-line focus:outline-no', '<input className="focus:border-line focus:outline-none" />'],
    ['<p className="text-danger" />', '<p className="text-danger" />'],
    ['strokeDasharray="none"', '<circle strokeDasharray="none" />'],
    ['<div style={{ width: 0, borderLeft: 0, borderBottom:', '<div style={{ width: 0, borderLeft: 0, borderBottom: "none" }} />'],
    ['<div style={{ width: "var(--sz-btn)" }} />', '<div style={{ width: "var(--sz-btn)" }} />'],
  ])('TSX: %s', (_name, text) => {
    expect(tsx(text)).toEqual([])
  })

  it("permits empty dash arrays and imports", () => {
    const text = [
      "import x from './border-left-2px.css'",
      "type Edge = 'border-left: 2px'",
      "console.log('border-left: 2px dashed #fff')",
      'export const f = (ctx: CanvasRenderingContext2D) => ctx.setLineDash([])',
      'export const g = (ctx: CanvasRenderingContext2D) => ctx.setLineDash([0])',
    ].join('\n')
    expect(rulesOf('web/src/a.ts', text)).toEqual([])
  })
})

describe("diagnostics", () => {
  it("reports declaration and line", () => {
    const { violations } = scanFile('web/src/a.css', ['.a {', '  color: var(--c-ink);', '  border-left: 2px solid var(--c-line);', '}'].join('\n'))
    expect(violations.map((v) => `${v.line} ${v.rule}`).sort()).toEqual(['3 one-sided-line', '3 raw-px'])
    expect(violations.every((v) => v.text.includes('border-left'))).toBe(true)
  })

  it("explains each rule", () => {
    for (const reason of Object.values(RULES)) expect(reason.length).toBeGreaterThan(10)
  })

  it("counts once per declaration and rule", () => {
    expect(scanFile('web/src/a.css', '.a { padding: 12px 8px 4px; }').violations).toHaveLength(1)
  })
})

describe('design-ignore', () => {
  it("honors justified exceptions on adjacent lines", () => {
    const text = [
      '.a {',
      '  stroke-dasharray: 4 2; /* design-ignore: progress arc */',
      '  /* design-ignore: progress arc */',
      '  stroke-dasharray: 8 2;',
      '  stroke-dasharray: 8 2;',
      '}',
    ].join('\n')
    const r = scanFile('web/src/a.css', text)
    expect(r.problems).toEqual([])
    expect(r.violations.map((v) => v.line)).toEqual([5])
  })

  it("supports TypeScript directives", () => {
    const text = ["export const a = '<circle stroke-dasharray=\"4 2\" />' // design-ignore: arc", '// design-ignore: arc', "export const b = 'border-left: 2px solid red'"].join('\n')
    const r = scanFile('web/src/a.ts', text)
    expect(r.violations).toEqual([])
    expect(r.problems).toEqual([])
  })

  it("requires a reason", () => {
    const r = scanFile('web/src/a.css', '.a { stroke-dasharray: 4 2; } /* design-ignore */\n')
    expect(r.problems.map((p) => p.rule)).toEqual(['ignore-reason'])
  })

  it("ignores directives inside strings", () => {
    const r = scanFile('web/src/a.ts', "export const a = 'design-ignore: x'\nexport const b = 'border-left: 2px'\n")
    expect(r.violations.map((v) => v.line)).toContain(2)
  })
})

describe("summary", () => {
  it("accepts clean files", () => {
    expect(checkViolations([])).toEqual([])
  })

  it("identifies each offending file", () => {
    const problems = checkViolations([
      { file: 'web/src/Old.tsx', line: 9, rule: 'raw-px', text: 'width: 12px' },
      { file: 'web/src/Old.tsx', line: 12, rule: 'raw-px', text: 'height: 4px' },
      { file: 'web/src/Old.tsx', line: 3, rule: 'dashed-line', text: 'dashed' },
      { file: 'web/src/New.tsx', line: 1, rule: 'raw-color', text: '#123456' },
    ])
    expect(problems.map((p) => [p.file, p.rule, p.line])).toEqual([
      ['web/src/New.tsx', 'raw-color', 1],
      ['web/src/Old.tsx', 'dashed-line', 3],
      ['web/src/Old.tsx', 'raw-px', 9],
    ])
    expect(problems[2].message).toContain('(2)')
    expect(problems[2].where).toEqual(['web/src/Old.tsx:9  width: 12px', 'web/src/Old.tsx:12  height: 4px'])
  })
})

describe("temporary repository", () => {
  const CLEAN = '.a { color: var(--c-ink); padding: var(--sp-3); }\n'

  it("accepts compliant files", () => {
    const { root } = tmpRoot({ 'web/src/a.css': CLEAN })
    expect(lintRepo({ root })).toMatchObject({ problems: [], violations: [] })
  })

  it("explains each invalid example", () => {
    const { root, write } = tmpRoot({ 'web/src/a.css': CLEAN, 'web/src/A.tsx': 'export const A = () => <div className="p-3" />\n' })
    expect(lintRepo({ root }).problems).toEqual([])
    const samples: [string, string, string, Rule][] = [
      ['web/src/a.css', '.a { border-left: 2px solid var(--c-line); }\n', 'border-left', 'one-sided-line'],
      ['web/src/a.css', '.a { box-shadow: inset 3px 0 0 var(--c-line); }\n', 'inset 3px 0 0', 'one-sided-line'],
      ['web/src/a.css', '.a { border: 1px dashed var(--c-line); }\n', 'dashed', 'dashed-line'],
      ['web/src/a.css', '.a { color: #123456; }\n', '#123456', 'raw-color'],
      ['web/src/a.css', '.a { transition: opacity 200ms; }\n', '200ms', 'raw-ms'],
      ['web/src/a.css', '.a { background: rgb(93 110 243 / .12); }\n', 'rgb(93 110 243', 'pale-surface'],
      ['web/src/a.css', '.a:focus { outline: 2px solid var(--c-accent); }\n', 'outline', 'coloured-focus'],
      ['web/src/A.tsx', 'export const A = () => <span className="h-2 w-2 rounded-full bg-ok" />\n', 'rounded-full', 'colour-dot'],
      ['web/src/A.tsx', 'export const A = () => <div className="text-[15px]" />\n', 'text-[15px]', 'raw-px'],
    ]
    for (const [file, text, snippet, rule] of samples) {
      write(file, text)
      const problems = lintRepo({ root }).problems
      const hit = problems.find((p) => p.rule === rule && p.file === file)
      expect(hit, `${file} should trigger ${rule}: ${text}`).toBeDefined()
      expect(hit?.message).toContain(RULES[rule])
      expect(hit?.where?.join('\n')).toContain(snippet)
      expect(hit?.where?.[0]).toMatch(new RegExp(`^${file.replace('.', '\\.')}:1 `))
      write(file, file.endsWith('.css') ? CLEAN : 'export const A = () => <div className="p-3" />\n')
    }
    expect(lintRepo({ root }).problems).toEqual([])
  })

  it("includes existing violations", () => {
    const { root } = tmpRoot({ 'web/src/old.css': '.a { border-left: 2px solid var(--c-line); }\n' })
    expect(lintRepo({ root }).problems.map((p) => p.rule).sort()).toEqual(['one-sided-line', 'raw-px'])
  })

  it("rejects unexplained design exceptions", () => {
    const { root } = tmpRoot({ 'web/src/a.css': '.a { stroke-dasharray: 4 2; } /* design-ignore */\n' })
    expect(lintRepo({ root }).problems.map((p) => p.rule)).toEqual(['ignore-reason'])
  })

  it("limits scanning to application files", () => {
    const bad = '.a { border-left: 2px dashed #fff; }\n'
    const { root } = tmpRoot({
      'web/src/a.css': CLEAN,
      'web/src/design/x.css': bad,
      'web/src/i18n/locales/ja.ts': "export default { a: 'border-left: 2px' }\n",
      'web/src/a.test.ts': "export const a = 'border-left: 2px dashed #fff'\n",
      'server/a.css': bad,
      'scripts/a.css': bad,
    })
    expect(lintRepo({ root })).toMatchObject({ problems: [], violations: [] })
  })
})

describe("report", () => {
  it("returns one with locations and reasons", () => {
    const lines: string[] = []
    const code = report(
      {
        problems: [{ rule: 'one-sided-line', file: 'web/src/a.css', line: 3, message: RULES['one-sided-line'], where: ['web/src/a.css:3  border-left: 2px'] }],
        violations: [],
      },
      (s) => lines.push(s),
    )
    expect(code).toBe(1)
    expect(lines.join('\n')).toContain('web/src/a.css:3  [one-sided-line]')
    expect(lines.join('\n')).toContain('border-left: 2px')
  })

  it("returns zero on success", () => {
    const lines: string[] = []
    expect(report({ problems: [], violations: [] }, (s) => lines.push(s))).toBe(0)
    expect(lines[0]).toContain('No problems')
  })
})
