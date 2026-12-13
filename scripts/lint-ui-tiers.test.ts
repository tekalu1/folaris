import { describe, expect, it } from 'vitest'
import { lintRepo, lintTree, type Files } from './lint-ui-tiers'

const BUTTON = `
import type { ReactNode } from 'react'
export interface ButtonProps { icon: ReactNode; label?: string; children?: ReactNode }
export function Button({ icon, label, children }: ButtonProps) {
  return <button type="button" aria-label={children ? undefined : label}>{icon}{children}</button>
}
`
const BLOCK = `
import { Button } from '../parts/Button'
import { t } from 'i18next'
export function Row() {
  return <Button icon={<i />} label={t('row.add')} />
}
`
const SCREEN = `
import { Row } from '../ui/blocks/Row'
import { Button } from '../ui/parts/Button'
import { t } from 'i18next'
export function Home() {
  return <div><Row /><Button icon={<i />}>{t('home.save')}</Button></div>
}
`
const base = (): Files => ({
  'web/src/ui/parts/Button.tsx': BUTTON,
  'web/src/ui/blocks/Row.tsx': BLOCK,
  'web/src/screens/Home.tsx': SCREEN,
  'web/src/lib/format.ts': 'export const f = () => 1\n',
  'web/src/main.tsx': 'export {}\n',
  'web/src/App.tsx': 'export {}\n',
  'web/src/video/Composition.tsx': 'export const C = () => <div style={{ color: "red" }} />\n',
})
const rules = (files: Files) => lintTree(files).map((p) => `${p.rule}@${p.file}`)

describe("component layers", () => {
  it("accepts a valid tree", () => {
    expect(lintTree(base())).toEqual([])
  })

  describe("dependency direction", () => {
    it("rejects parts importing blocks", () => {
      const files = { ...base(), 'web/src/ui/parts/Button.tsx': `import { Row } from '../blocks/Row'\n${BUTTON}` }
      expect(rules(files)).toEqual(['tier-direction@web/src/ui/parts/Button.tsx'])
    })

    it("rejects blocks importing screens", () => {
      const files = { ...base(), 'web/src/ui/blocks/Row.tsx': `import { Home } from '../../screens/Home'\n${BLOCK}` }
      expect(rules(files)).toEqual(['tier-direction@web/src/ui/blocks/Row.tsx'])
    })

    it("checks dynamic imports and re-exports", () => {
      const files = {
        ...base(),
        'web/src/ui/parts/A.ts': `export const lazy = () => import('../blocks/Row')\n`,
        'web/src/ui/parts/B.ts': `export * from '../blocks/Row'\n`,
        'web/src/ui/parts/C.ts': `export type X = import('../../screens/Home').Y\n`,
      }
      expect(rules(files).sort()).toEqual(['tier-direction@web/src/ui/parts/A.ts', 'tier-direction@web/src/ui/parts/B.ts', 'tier-direction@web/src/ui/parts/C.ts'])
    })

  })

  describe("elements and styles", () => {
    it("rejects raw buttons in screens", () => {
      const files = { ...base(), 'web/src/screens/Home.tsx': `export const Home = () => <button>x</button>\n` }
      expect(rules(files)).toEqual(['raw-element@web/src/screens/Home.tsx'])
    })

    it("requires primitives in blocks", () => {
      const files = {
        ...base(),
        'web/src/ui/blocks/Row.tsx': `export const Row = () => <button>x</button>\n`,
        'web/src/ui/parts/Chip.tsx': `export const Chip = () => <button>x</button>\n`,
      }
      expect(rules(files).sort()).toEqual(['raw-element@web/src/ui/blocks/Row.tsx', 'raw-element@web/src/ui/parts/Chip.tsx'])
    })

    it("checks button roles", () => {
      const files = { ...base(), 'web/src/screens/Home.tsx': `export const Home = () => <div role="button" tabIndex={0}>x</div>\n` }
      expect(rules(files)).toEqual(['raw-element@web/src/screens/Home.tsx'])
    })

    it("checks form controls in screens and blocks", () => {
      const files = {
        ...base(),
        'web/src/screens/Home.tsx': `export const Home = () => <div><input /><select /><textarea /></div>\n`,
        'web/src/ui/blocks/Row.tsx': `export const Row = () => <div role="checkbox" />\n`,
      }
      const found = lintTree(files)
      expect(found.filter((p) => p.file === 'web/src/screens/Home.tsx')).toHaveLength(3)
      expect(found.filter((p) => p.file === 'web/src/ui/blocks/Row.tsx')).toHaveLength(1)
    })

    it("allows native controls in primitives", () => {
      const files = { ...base(), 'web/src/ui/parts/Field.tsx': `export const Field = () => <label><input /><select /><textarea /></label>\n` }
      expect(lintTree(files)).toEqual([])
    })

    it("checks inline styles", () => {
      const files = {
        ...base(),
        'web/src/screens/Home.tsx': `export const Home = () => <div style={{ width: 1 }} />\n`,
        'web/src/ui/blocks/Row.tsx': `export const Row = () => <div style="x" />\n`,
        'web/src/ui/parts/Bar.tsx': `export const Bar = ({ w }: { w: number }) => <div style={{ width: w }} />\n`,
      }
      expect(rules(files).sort()).toEqual(['style-attr@web/src/screens/Home.tsx', 'style-attr@web/src/ui/blocks/Row.tsx'])
    })

    it("excludes test JSX", () => {
      const files = { ...base(), 'web/src/screens/Home.test.tsx': `export const x = <button style={{}}>x</button>\n` }
      expect(lintTree(files)).toEqual([])
    })
  })

  describe("buttons", () => {
    const screen = (jsx: string, head = '') => ({
      ...base(),
      'web/src/screens/Home.tsx': `import { Button } from '../ui/parts/Button'\nimport { t } from 'i18next'\n${head}\nexport const Home = () => ${jsx}\n`,
    })

    it("rejects text alone", () => {
      expect(rules(screen('<Button>Save</Button>'))).toEqual(['button-icon@web/src/screens/Home.tsx'])
      expect(rules(screen("<Button>{t('home.save')}</Button>"))).toEqual(['button-icon@web/src/screens/Home.tsx'])
    })

    it("rejects empty icons", () => {
      for (const icon of ['icon=""', 'icon={null}', 'icon={undefined}', 'icon={false}']) {
        expect(rules(screen(`<Button ${icon}>{t('a')}</Button>`))).toEqual(['button-icon@web/src/screens/Home.tsx'])
      }
    })

    it("allows icons with text", () => {
      expect(lintTree(screen("<Button icon={<i />}>{t('home.save')}</Button>"))).toEqual([])
    })

    it("requires accessible names", () => {
      expect(rules(screen('<Button icon={<i />} />'))).toEqual(['button-label@web/src/screens/Home.tsx'])
    })

    it("checks empty labels", () => {
      for (const label of ['label="Close"', "label={'Close'}", 'label={`Close`}', "label={cond ? 'a' : t('b')}"]) {
        expect(rules(screen(`<Button icon={<i />} ${label} />`)), label).toEqual(['button-label@web/src/screens/Home.tsx'])
      }
      expect(rules(screen('<Button icon={<i />} label={text} />', "const text = 'Close'"))).toEqual(['button-label@web/src/screens/Home.tsx'])
    })

    it("checks icon labels", () => {
      for (const label of ["label={t('a.close')}", "label={on ? t('a') : t('b')}", "label={i18n.t('a')}", 'label={label}', "label={name ?? t('a')}"]) {
        expect(lintTree(screen(`<Button icon={<i />} ${label} />`)), label).toEqual([])
      }
      expect(lintTree(screen('<Button icon={<i />} label={text} />', "const text = t('a')"))).toEqual([])
    })

    it("recognizes aliased imports", () => {
      const files = {
        ...base(),
        'web/src/screens/Home.tsx': `import { Button as Btn } from '../ui/parts/Button'\nexport const Home = () => <Btn>x</Btn>\n`,
      }
      expect(rules(files)).toEqual(['button-icon@web/src/screens/Home.tsx'])
    })

    it("checks icon props", () => {
      const optional = BUTTON.replace('icon: ReactNode', 'icon?: ReactNode')
      expect(rules({ ...base(), 'web/src/ui/parts/Button.tsx': optional })).toEqual(['button-contract@web/src/ui/parts/Button.tsx'])
    })

    it("checks prop definitions", () => {
      const noIcon = BUTTON.replace('icon: ReactNode; ', '')
      const noLabel = BUTTON.replace('label?: string; ', '')
      expect(rules({ ...base(), 'web/src/ui/parts/Button.tsx': noIcon })).toEqual(['button-contract@web/src/ui/parts/Button.tsx'])
      expect(rules({ ...base(), 'web/src/ui/parts/Button.tsx': noLabel })).toEqual(['button-contract@web/src/ui/parts/Button.tsx'])
    })
  })

  describe("file placement", () => {
    it("rejects unclassified TSX", () => {
      const files = { ...base(), 'web/src/components/New.tsx': 'export const N = () => <div />\n' }
      expect(rules(files)).toEqual(['tier-place@web/src/components/New.tsx'])
    })

    it("checks UI subdirectories", () => {
      const files = { ...base(), 'web/src/ui/widgets/W.tsx': 'export const W = () => <div />\n' }
      expect(rules(files)).toEqual(['tier-place@web/src/ui/widgets/W.tsx'])
    })

    it("allows entry points", () => {
      const files = { ...base(), 'web/src/lib/Old.test.tsx': 'export const x = <button>x</button>\n' }
      expect(lintTree(files)).toEqual([])
    })
  })

  it("reports line numbers", () => {
    const files = { ...base(), 'web/src/screens/Home.tsx': `import 'x'\n\nexport const Home = () => (\n  <div>\n    <button>x</button>\n  </div>\n)\n` }
    expect(lintTree(files)).toMatchObject([{ rule: 'raw-element', file: 'web/src/screens/Home.tsx', line: 5 }])
  })
})

describe("current tree", () => {
  it("passes component checks", () => {
    expect(lintRepo()).toEqual([])
  })
})
