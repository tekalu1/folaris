import { describe, expect, it } from 'vitest'
import { checkDicts, checkJapanese, checkUsage, lintRepo, scanFile } from './lint-i18n'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const scan = (name: string, text: string) => scanFile(name, text)

describe("hardcoded text", () => {
  it("checks JSX, attributes and templates", () => {
    const r = scan(
      'web/src/pages/New.tsx',
      [
        "export function New() {",
        "  const label = '\u30ed\u30b0\u30a4\u30f3'",
        '  return (',
        '    <div title="\u984c\u5b57" aria-label={`\u4fdd\u5b58 ${1}`}>',
        '      \u66f8\u304d\u51fa\u3057',
        '      <input placeholder="\u691c\u7d22" />',
        '    </div>',
        '  )',
        '}',
      ].join('\n'),
    )
    expect(r.violations.map((v) => v.line)).toEqual([2, 4, 4, 5, 6])
  })

  it("excludes comments, types and logging", () => {
    const r = scan(
      'web/src/pages/New.tsx',
      [
        '// \u30b3\u30e1\u30f3\u30c8\u306e\u65e5\u672c\u8a9e',
        "type Mode = '\u65e5\u672c\u8a9e'",
        "console.log('\u30ed\u30b0')",
        "const a = '\u3042' // i18n-ignore: \u56fa\u6709\u540d",
        '// i18n-ignore: \u6b21\u306e\u884c\u306f\u691c\u7d22\u8a9e',
        "const b = '\u3044'",
      ].join('\n'),
    )
    expect(r.violations).toEqual([])
    expect(r.problems).toEqual([])
  })

  it("rejects unexplained exceptions", () => {
    const r = scan('web/src/a.ts', "const a = '\u3042' // i18n-ignore\n")
    expect(r.problems.map((p) => p.rule)).toContain('ignore-reason')
  })

  it("checks CSS content and HTML", () => {
    expect(scan('web/src/a.css', '/* Optional response body. */\n.a::after { content: "\u5b8c\u4e86"; }\n').violations).toHaveLength(1)
    const html = scan('web/index.html', '<!-- \u65e5\u672c\u8a9e -->\n<title>\u984c\u5b57</title>\n<p title="\u8aac\u660e">\u672c\u6587</p>\n')
    expect(html.violations.map((v) => v.line).sort()).toEqual([2, 3, 3])
  })
})

describe("literal diagnostics", () => {
  it("groups violations by file", () => {
    const problems = checkJapanese([
      { file: 'web/src/b.tsx', line: 3, text: '\u3044' },
      { file: 'web/src/a.tsx', line: 1, text: '\u3042' },
      { file: 'web/src/a.tsx', line: 5, text: '\u3046' },
    ])
    expect(problems.map((p) => [p.rule, p.file, p.line])).toEqual([
      ['hardcoded-japanese', 'web/src/a.tsx', 1],
      ['hardcoded-japanese', 'web/src/b.tsx', 3],
    ])
    expect(problems[0].where).toEqual(['web/src/a.tsx:1  \u3042', 'web/src/a.tsx:5  \u3046'])
    expect(checkJapanese([])).toEqual([])
  })

  it("checks all source files", () => {
    const root = mkdtempSync(path.join(tmpdir(), 'i18n-lint-'))
    mkdirSync(path.join(root, 'web', 'src'), { recursive: true })
    mkdirSync(path.join(root, 'locales', 'ja'), { recursive: true })
    mkdirSync(path.join(root, 'locales', 'en'), { recursive: true })
    writeFileSync(path.join(root, 'locales', 'ja', 'ui.json'), '{}')
    writeFileSync(path.join(root, 'locales', 'en', 'ui.json'), '{}')
    writeFileSync(path.join(root, 'web', 'src', 'A.ts'), "export const a = '\u3042'\n")
    const localesDir = path.join(root, 'locales')
    expect(lintRepo({ root, localesDir, allowFile: path.join(root, 'none.json') }).problems.map((p) => p.rule)).toEqual(['hardcoded-japanese'])
    writeFileSync(path.join(root, 'web', 'src', 'A.ts'), "export const a = '\u3042' // i18n-ignore: \u8a66\u9a13\u306e\u56fa\u6709\u540d\n")
    expect(lintRepo({ root, localesDir, allowFile: path.join(root, 'none.json') }).problems).toEqual([])
  })
})

describe("dictionaries", () => {
  const ok = { ja: { ui: { a: { b: '\u3053\u3093\u306b\u3061\u306f {{name}}' }, n_one: '1 \u4ef6', n_other: '{{count}} \u4ef6' } }, en: { ui: { a: { b: 'Hello {{name}}' }, n_one: '1 item', n_other: '{{count}} items' } } }
  const plain = { ja: { ui: { a: { b: '\u3053\u3093\u306b\u3061\u306f {{name}}' } } }, en: { ui: { a: { b: 'Hello {{name}}' } } } }

  it("accepts matching translations", () => {
    expect(checkDicts(plain)).toEqual([])
  })

  it("rejects missing keys, placeholders and translations", () => {
    expect(checkDicts({ ja: plain.ja, en: { ui: {} } }).map((p) => p.rule)).toContain('dict-missing-key')
    expect(checkDicts({ ja: plain.ja, en: { ui: { a: { b: 'Hello' } } } }).map((p) => p.rule)).toContain('dict-interpolation')
    expect(checkDicts({ ja: plain.ja, en: { ui: { a: { b: '\u3053\u3093\u306b\u3061\u306f {{name}}' } } } }).map((p) => p.rule)).toContain('untranslated')
    expect(checkDicts({ ja: { ui: { a: 'Studio' } }, en: { ui: { a: 'Studio' } } }).map((p) => p.rule)).toContain('untranslated')
    expect(checkDicts({ ja: { ui: { a: 'Studio' } }, en: { ui: { a: 'Studio' } } }, { sameAsJa: ['ui:a'] })).toEqual([])
  })

  it("checks plural categories per locale", () => {
    const rules = checkDicts(ok).map((p) => p.rule)
    expect(rules).toContain('dict-plural')
  })
})

describe("key usage", () => {
  const dicts = { ja: { ui: { used: '\u3042', unused: '\u3044', withVar: '{{n}} \u4ef6' } }, en: { ui: { used: 'a', unused: 'b', withVar: '{{n}} items' } } }
  const u = (key: string, bare = false) => ({ file: 'web/src/a.tsx', line: 1, ns: 'ui', key, bare })

  it("rejects unknown keys", () => {
    expect(checkUsage(dicts, [u('nothing')], []).map((p) => p.rule)).toContain('missing-key')
  })

  it("accounts for dynamic prefixes", () => {
    const used = [u('used'), u('withVar')]
    expect(checkUsage(dicts, used, []).map((p) => p.message)).toEqual([expect.stringContaining('ui:unused')])
    expect(checkUsage(dicts, used, [{ ns: 'ui', key: 'unus' }])).toEqual([])
  })

  it("requires interpolation values", () => {
    expect(checkUsage(dicts, [u('used'), u('unused'), u('withVar', true)], []).map((p) => p.rule)).toEqual(['missing-interpolation'])
  })
})

describe("application", () => {
  it("passes lint", () => {
    const { problems } = lintRepo()
    expect(problems.map((p) => `${p.file}:${p.line} [${p.rule}] ${p.message}`)).toEqual([])
  })
})
