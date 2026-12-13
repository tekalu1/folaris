import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkOutside, lintRepo, MODULE_DIR, REASON, scanFile } from './lint-motion'

const kinds = (name: string, text: string) => scanFile(name, text).violations.map((v) => v.kind)

describe("motion outside primitives", () => {
  it("detects Tailwind transitions", () => {
    expect(kinds('web/src/components/A.tsx', '<button className="rounded transition-colors hover:bg-hover" />')).toEqual(['tailwind-motion'])
    expect(kinds('web/src/components/A.tsx', 'const c = `p-2 duration-${ms}`')).toEqual(['tailwind-motion'])
    expect(kinds('web/src/components/A.tsx', "cn('hover:ease-out', 'md:delay-100', 'animate-spin', '[&:hover]:transition')")).toEqual(['tailwind-motion', 'tailwind-motion', 'tailwind-motion', 'tailwind-motion'])
    expect(kinds('web/src/components/A.tsx', "const c = 'hover:[transition:all_1s]'")).toEqual(['tailwind-motion'])
  })

  it("allows disabled transitions", () => {
    expect(kinds('web/src/components/A.tsx', "const c = 'motion-reduce:transition-none animate-none'")).toEqual([])
    expect(kinds('web/src/components/A.tsx', "const c = 'translate-y-1 durable easel transitional'")).toEqual([])
    expect(kinds('web/src/components/A.tsx', "const b = { transitionOut: { type: 'cut', frames: 6 } }")).toEqual([])
  })

  it("checks inline transitions", () => {
    expect(kinds('web/src/components/A.tsx', "const s = { transition: 'all .2s' }")).toEqual(['style-motion'])
    expect(kinds('web/src/components/A.tsx', "const s = { transitionDuration: '1s', 'animation-name': 'x' }")).toEqual(['style-motion', 'style-motion'])
    expect(kinds('web/src/components/A.tsx', "el.style.transition = 'none'")).toEqual(['style-motion'])
  })

  it("checks animate calls and imports", () => {
    expect(kinds('web/src/components/A.tsx', 'el.animate([{ opacity: 0 }, { opacity: 1 }], 200)')).toEqual(['waapi'])
    expect(kinds('web/src/components/A.tsx', "import { motion } from 'motion/react'")).toEqual(['motion-import'])
    expect(kinds('web/src/components/A.tsx', "import { motion } from 'framer-motion'")).toEqual(['motion-import'])
    expect(kinds('web/src/components/A.ts', "export { animate } from 'motion'")).toEqual(['motion-import'])
    expect(kinds('web/src/components/A.ts', "const m = await import('motion/react')")).toEqual(['motion-import'])
  })

  it("checks CSS animation", () => {
    const css = ['.a { transition: opacity .2s; }', '.b { animation: spin 1s linear infinite; }', '@keyframes spin { to { opacity: 1 } }', '.c { @apply transition-colors; }'].join('\n')
    expect(kinds('web/src/a.css', css)).toEqual(['css-transition', 'css-animation', 'css-keyframes', 'tailwind-motion'])
    expect(kinds('web/src/a.css', '.a { transition: none; animation: none; }\n/* transition: all 1s */\n:root { --transition-duration-x: 1s; }')).toEqual([])
  })

  it("allows motion imports inside primitives", () => {
    expect(kinds('web/src/ui/parts/motion/Presence.tsx', "import { motion } from 'motion/react'\nconst c = 'transition-colors'")).toEqual([])
  })
})

describe("motion constants", () => {
  it("detects hardcoded timing and spring values", () => {
    const inModule = (text: string) => kinds('web/src/ui/parts/motion/values.ts', text)
    expect(inModule('const t = { type: "tween", duration: 0.3 }')).toEqual(['timing-literal'])
    expect(inModule('const t = { delay: 0.1, stiffness: 300, damping: 20, bounce: 0.2 }')).toEqual(['timing-literal', 'timing-literal', 'timing-literal', 'timing-literal'])
    expect(inModule('const t = { ease: [0.2, 0.7, 0.2, 1] }')).toEqual(['timing-literal'])
  })

  it("allows tokens and transforms", () => {
    const inModule = (text: string) => kinds('web/src/ui/parts/motion/values.ts', text)
    expect(inModule('const t = { duration: parseSeconds(x), bounce: tokenNumber(y), ease: parseEase(z) }')).toEqual([])
    expect(inModule('const t = { opacity: 0.5, scale: 0.96, y: 12 }')).toEqual([])
  })

  it("explains invalid constants", () => {
    const root = mkdtempSync(path.join(tmpdir(), 'motion-lint-'))
    mkdirSync(path.join(root, MODULE_DIR), { recursive: true })
    writeFileSync(path.join(root, MODULE_DIR, 'values.ts'), 'export const t = { duration: 0.3 }\n')
    const { problems } = lintRepo({ root })
    expect(problems.map((p) => p.rule)).toEqual(['timing-literal'])
    expect(problems[0].message).toContain(REASON['timing-literal'])
  })
})

describe('motion-ignore', () => {
  it("requires exception reasons", () => {
    expect(kinds('web/src/a.ts', "const c = 'transition' // motion-ignore: external class")).toEqual([])
    expect(kinds('web/src/a.ts', "// motion-ignore: external class below\nconst c = 'transition'")).toEqual([])
    expect(scanFile('web/src/a.ts', "const c = 'transition' // motion-ignore").problems.map((p) => p.rule)).toEqual(['ignore-reason'])
  })

  it("ignores directives in strings", () => {
    expect(kinds('web/src/a.ts', "const c = 'transition motion-ignore: x'")).toEqual(['tailwind-motion'])
  })
})

describe("motion boundaries", () => {
  it("rejects transitions outside primitives", () => {
    const root = mkdtempSync(path.join(tmpdir(), 'motion-lint-'))
    mkdirSync(path.join(root, 'web', 'src', 'components'), { recursive: true })
    writeFileSync(path.join(root, 'web', 'src', 'components', 'New.tsx'), 'export const New = () => <i className="transition-all duration-300" />\n')
    const { problems } = lintRepo({ root })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatchObject({ rule: 'motion-outside', file: 'web/src/components/New.tsx', line: 1 })
    expect(problems[0].message).toContain('web/src/ui/parts/motion')
    expect(problems[0].where?.[0]).toContain('[tailwind-motion]')
  })

  it("reports offending files", () => {
    const items = [
      { file: 'web/src/Old.tsx', line: 4, kind: 'css-transition' as const, text: 'transition: opacity .2s' },
      { file: 'web/src/New.tsx', line: 1, kind: 'tailwind-motion' as const, text: 'transition' },
      { file: 'web/src/Old.tsx', line: 2, kind: 'tailwind-motion' as const, text: 'duration-300' },
    ]
    expect(checkOutside(items).map((p) => `${p.rule}:${p.file}:${p.line}`)).toEqual(['motion-outside:web/src/New.tsx:1', 'motion-outside:web/src/Old.tsx:4'])
    expect(checkOutside(items)[1].message).toContain('(2)')
    expect(checkOutside([])).toEqual([])
  })
})

describe("application", () => {
  it("passes lint", () => {
    const { problems } = lintRepo()
    expect(problems.map((p) => `${p.file}:${p.line} [${p.rule}] ${p.message}`)).toEqual([])
  })
})
