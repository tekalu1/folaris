
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'ts5'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const LOCALES_DIR = path.join(ROOT, 'web', 'src', 'i18n', 'locales')

const SCAN_FILES = ['web/index.html']
const SCAN_DIRS = ['web/src']
const TS_EXT = new Set(['.ts', '.tsx'])
const EXT = new Set(['.ts', '.tsx', '.css'])
const EXCLUDE = [/\.test\.tsx?$/, /web\/src\/i18n\/locales\//]

export const JP = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u
const PLURAL = /_(zero|one|two|few|many|other)$/

export interface Violation {
  file: string
  line: number
  text: string
}
export interface UsedKey {
  file: string
  line: number
  ns: string
  key: string
  bare: boolean
}
export interface Problem {
  rule: string
  file: string
  line: number
  message: string
  where?: string[]
  whereNote?: string
}
export interface ScanResult {
  violations: Violation[]
  used: UsedKey[]
  dynamic: { ns: string; key: string }[]
  problems: Problem[]
}


const IGNORE_MARK = /i18n-ignore\b\s*:?\s*(.*?)\s*(?:\*\/|-->)?\s*$/
const DYNAMIC_MARK = /i18n-dynamic\s*:\s*([\w.:-]+)/g

function readMarks(name: string, text: string): { ignored: (line: number) => boolean; dynamic: string[]; problems: Problem[] } {
  const problems: Problem[] = []
  const dynamic: string[] = []
  const marks = new Map<number, string>()
  const lines = text.split('\n')
  lines.forEach((body, index) => {
    const line = index + 1
    const at = body.indexOf('i18n-ignore')
    if (at !== -1) {
      const before = body.slice(0, at)
      const inComment = /\/\/|\/\*|^\s*\*|<!--/.test(before)
      if (inComment) {
        const m = IGNORE_MARK.exec(body.slice(at))
        const reason = (m?.[1] ?? '').trim()
        if (!reason) {
          problems.push({ rule: 'ignore-reason', file: name, line, message: 'i18n-ignore requires a reason' })
        }
        marks.set(line, reason)
      }
    }
    for (const m of body.matchAll(DYNAMIC_MARK)) {
      const before = body.slice(0, m.index)
      if (/\/\/|\/\*|^\s*\*/.test(before)) dynamic.push(m[1])
    }
  })
  const onlyComment = (ln: number) => /^\s*(\/\/|\/\*|\*|<!--)/.test(lines[ln - 1] ?? '')
  const ignored = (ln: number) => marks.has(ln) || (marks.has(ln - 1) && onlyComment(ln - 1))
  return { ignored, dynamic, problems }
}

/* ==================== TypeScript / TSX ==================== */

function insideConsole(node: ts.Node): boolean {
  let cur: ts.Node | undefined = node.parent
  while (cur) {
    if (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression) && cur.expression.expression.getText() === 'console') return true
    cur = cur.parent
  }
  return false
}

function insideType(node: ts.Node): boolean {
  let cur: ts.Node | undefined = node.parent
  while (cur) {
    if (ts.isLiteralTypeNode(cur)) return true
    cur = cur.parent
  }
  return false
}

function insideModuleSpecifier(node: ts.Node): boolean {
  const parent = node.parent
  return Boolean(parent && (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)))
}

function scanTs(name: string, text: string): ScanResult {
  const kind = name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.ESNext, true, kind)
  const { ignored, dynamic, problems } = readMarks(name, text)
  const violations: Violation[] = []
  const used: UsedKey[] = []
  const reactI18n = /from\s+['"]react-i18next['"]/.test(text)
  const lineOf = (pos: number) => ts.getLineAndCharacterOfPosition(source, pos).line + 1
  const push = (node: ts.Node, body: string) => {
    if (!JP.test(body)) return
    if (insideConsole(node) || insideType(node) || insideModuleSpecifier(node)) return
    const line = lineOf(node.getStart())
    if (ignored(line)) return
    violations.push({ file: name, line, text: body.replace(/\s+/g, ' ').trim().slice(0, 80) })
  }
  const keyOf = (node: ts.Node): { key: string; bare: boolean } | null => {
    if (!ts.isCallExpression(node)) return null
    const expr = node.expression
    const isBareT = ts.isIdentifier(expr) && expr.text === 't' && reactI18n
    const isMemberT = ts.isPropertyAccessExpression(expr) && expr.name.text === 't' && ['i18n', 'i18next'].includes(expr.expression.getText())
    if (!isBareT && !isMemberT) return null
    const first = node.arguments[0]
    if (!first || !ts.isStringLiteral(first)) return null
    return { key: first.text, bare: node.arguments.length < 2 }
  }
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node)) push(node, node.text)
    else if (ts.isNoSubstitutionTemplateLiteral(node)) push(node, node.text)
    else if (ts.isTemplateExpression(node)) {
      const body = node.head.text + node.templateSpans.map((s) => s.literal.text).join('')
      push(node, body)
    } else if (ts.isJsxText(node)) {
      const body = node.getText()
      if (body.trim()) push(node, body)
    }
    const call = keyOf(node)
    if (call) {
      const line = lineOf(node.getStart())
      used.push({ file: name, line, ...splitKey(call.key), bare: call.bare })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { violations, used, dynamic: dynamic.map((key) => splitKey(key)), problems }
}

/* ==================== CSS ==================== */

function scanCss(name: string, text: string): ScanResult {
  const { ignored, dynamic, problems } = readMarks(name, text)
  const violations: Violation[] = []
  const code = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  for (const m of code.matchAll(/(?<![\w-])content\s*:\s*([^;}]*)/g)) {
    for (const s of m[1].matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)) {
      const body = s[1] ?? s[2]
      if (!JP.test(body)) continue
      const pos = (m.index ?? 0) + m[0].length - m[1].length + s.index
      const line = 1 + (code.slice(0, pos).match(/\n/g)?.length ?? 0)
      if (!ignored(line)) violations.push({ file: name, line, text: body.slice(0, 80) })
    }
  }
  return { violations, used: [], dynamic: dynamic.map((key) => splitKey(key)), problems }
}

/* ==================== HTML ==================== */

const HTML_ATTRS = new Set(['title', 'aria-label', 'placeholder', 'alt'])

function scanHtml(name: string, text: string): ScanResult {
  const { dynamic, problems } = readMarks(name, text)
  const violations: Violation[] = []
  const lineAt = (pos: number) => 1 + (text.slice(0, pos).match(/\n/g)?.length ?? 0)
  const blank = (m: string) => m.replace(/[^\n]/g, ' ')
  const code = text
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/<script[\s\S]*?<\/script>/gi, blank)
    .replace(/<style[\s\S]*?<\/style>/gi, blank)
  for (const tag of code.matchAll(/<[\w-]+(?:\s+[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*\s*\/?>/g)) {
    for (const a of tag[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const body = a[2] ?? a[3]
      if (!HTML_ATTRS.has(a[1].toLowerCase()) || !JP.test(body)) continue
      violations.push({ file: name, line: lineAt((tag.index ?? 0) + (a.index ?? 0)), text: body.slice(0, 80) })
    }
  }
  for (const m of code.replace(/<[^>]+>/g, (t) => t.replace(/[^\n]/g, '<')).matchAll(/[^\n<>]*[^\s\n<>][^\n<>]*/g)) {
    const body = m[0].trim()
    if (!JP.test(body)) continue
    violations.push({ file: name, line: lineAt(m.index ?? 0), text: body.replace(/\s+/g, ' ').slice(0, 80) })
  }
  violations.sort((a, b) => a.line - b.line)
  return { violations, used: [], dynamic: dynamic.map((key) => splitKey(key)), problems }
}


export function scanFile(name: string, text: string): ScanResult {
  if (name.endsWith('.css')) return scanCss(name, text)
  if (name.endsWith('.html')) return scanHtml(name, text)
  return scanTs(name, text)
}

export function splitKey(raw: string): { ns: string; key: string } {
  const m = /^([\w-]+):(.+)$/.exec(raw)
  return m ? { ns: m[1], key: m[2] } : { ns: 'ui', key: raw }
}


export function checkJapanese(items: Violation[]): Problem[] {
  const byFile = new Map<string, Violation[]>()
  for (const it of items) byFile.set(it.file, [...(byFile.get(it.file) ?? []), it])
  return [...byFile.keys()].sort().map((file) => {
    const mine = byFile.get(file) ?? []
    const shown = mine.slice(0, 50)
    return {
      rule: 'hardcoded-japanese',
      file,
      line: shown[0]?.line ?? 0,
      message: `Move ${mine.length} hardcoded strings to the dictionary`,
      where: shown.map((it) => `${it.file}:${it.line}  ${it.text}`),
      whereNote: mine.length > shown.length ? 'First examples' : '',
    }
  })
}


export function flatten(obj: unknown, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> {
  for (const [k, v] of Object.entries((obj as Record<string, unknown>) ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out)
    else out[key] = v
  }
  return out
}

const varsOf = (s: unknown) => new Set([...String(s).matchAll(/\{\{\s*([\w.]+)[^}]*\}\}/g)].map((m) => m[1]))
const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x))

interface Grouped {
  forms?: Record<string, unknown>
  value?: unknown
}

function groupPlurals(flat: Record<string, unknown>): Record<string, Grouped> {
  const out: Record<string, Grouped> = {}
  for (const [k, v] of Object.entries(flat)) {
    const m = PLURAL.exec(k)
    if (m) {
      const base = k.slice(0, -m[0].length)
      out[base] ??= {}
      ;(out[base].forms ??= {})[m[1]] = v
    } else {
      out[k] ??= {}
      out[k].value = v
    }
  }
  return out
}

export type Dicts = Record<string, Record<string, unknown>>

export function checkDicts(dicts: Dicts, allow: { sameAsJa?: string[] } = {}): Problem[] {
  const problems: Problem[] = []
  const lngs = Object.keys(dicts)
  const same = new Set(allow.sameAsJa ?? [])
  const where = (lng: string, ns: string) => `web/src/i18n/locales/${lng}/${ns}.json`
  const nss = [...new Set(lngs.flatMap((l) => Object.keys(dicts[l])))].sort()
  for (const ns of nss) {
    const grouped: Record<string, Record<string, Grouped>> = {}
    for (const lng of lngs) {
      if (!dicts[lng][ns]) {
        problems.push({ rule: 'dict-missing-file', file: where(lng, ns), line: 0, message: `Missing namespace ${ns}` })
        continue
      }
      grouped[lng] = groupPlurals(flatten(dicts[lng][ns]))
    }
    const bases = [...new Set(Object.values(grouped).flatMap((g) => Object.keys(g)))].sort()
    for (const base of bases) {
      const id = `${ns}:${base}`
      for (const lng of Object.keys(grouped)) {
        const e = grouped[lng][base]
        if (!e) {
          problems.push({ rule: 'dict-missing-key', file: where(lng, ns), line: 0, message: `${id}: Missing key` })
          continue
        }
        const isPlural = Object.values(grouped).some((g) => g[base]?.forms)
        if (isPlural) {
          const need = new Intl.PluralRules(lng).resolvedOptions().pluralCategories
          const have = Object.keys(e.forms ?? {})
          const missing = need.filter((c) => !have.includes(c))
          const extra = have.filter((c) => !need.includes(c))
          if (e.value !== undefined) problems.push({ rule: 'dict-plural', file: where(lng, ns), line: 0, message: `${id}: Mixed plural and plain keys` })
          if (missing.length || extra.length) {
            problems.push({
              rule: 'dict-plural',
              file: where(lng, ns),
              line: 0,
              message: `${id} requires ${need.join(', ')}`,
            })
          }
        }
      }
      const ja = grouped.ja?.[base]
      const jaValues = ja?.forms ? Object.values(ja.forms) : ja ? [ja.value] : []
      const jaVars = new Set(jaValues.flatMap((v) => [...varsOf(v)]))
      for (const lng of Object.keys(grouped)) {
        if (lng === 'ja') continue
        const e = grouped[lng][base]
        if (!e) continue
        const values = e.forms ? Object.values(e.forms) : [e.value]
        const lv = new Set(values.flatMap((v) => [...varsOf(v)]))
        if (ja && !sameSet(lv, jaVars)) {
          problems.push({ rule: 'dict-interpolation', file: where(lng, ns), line: 0, message: `${id}: Placeholder mismatch` })
        }
        for (const v of values) {
          if (typeof v !== 'string') {
            problems.push({ rule: 'dict-type', file: where(lng, ns), line: 0, message: `${id}: Expected a string` })
            continue
          }
          if (same.has(id)) continue
          if (JP.test(v)) problems.push({ rule: 'untranslated', file: where(lng, ns), line: 0, message: `${id}: Japanese text in translation` })
          else if (jaValues.includes(v) && /\p{L}/u.test(v.replace(/\{\{[^}]*\}\}/g, ''))) {
            problems.push({ rule: 'untranslated', file: where(lng, ns), line: 0, message: `${id}: Untranslated value` })
          }
        }
      }
    }
  }
  return problems
}

export function checkUsage(dicts: Dicts, used: UsedKey[], dynamic: { ns: string; key: string }[]): Problem[] {
  const problems: Problem[] = []
  const english = dicts.en ?? {}
  const known = new Set<string>()
  const varMap = new Map<string, Set<string>>()
  for (const [ns, tree] of Object.entries(english)) {
    for (const [k, v] of Object.entries(flatten(tree))) {
      const id = `${ns}:${k.replace(PLURAL, '')}`
      known.add(id)
      varMap.set(id, new Set([...(varMap.get(id) ?? []), ...varsOf(v)]))
    }
  }
  for (const u of used) {
    const id = `${u.ns}:${u.key}`
    if (!known.has(id)) {
      problems.push({ rule: 'missing-key', file: u.file, line: u.line, message: `${id}: Missing translation` })
      continue
    }
    if (!u.bare) continue
    const left = [...(varMap.get(id) ?? [])]
    if (left.length) {
      problems.push({ rule: 'missing-interpolation', file: u.file, line: u.line, message: `${id}: Missing values for ${left.join(', ')}` })
    }
  }
  const usedIds = new Set(used.map((u) => `${u.ns}:${u.key}`))
  for (const id of [...known].sort()) {
    if (usedIds.has(id)) continue
    if (dynamic.some((d) => id.startsWith(`${d.ns}:${d.key}`))) continue
    const at = id.indexOf(':')
    const ns = id.slice(0, at)
    problems.push({ rule: 'unused-key', file: `web/src/i18n/locales/en/${ns}.json`, line: 0, message: `${id}: Unused key` })
  }
  return problems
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
  const files = SCAN_DIRS.flatMap((d) => walk(path.join(root, d)))
  for (const f of SCAN_FILES) {
    const p = path.join(root, f)
    if (existsSync(p)) files.push(p)
  }
  return files
    .map((p) => path.relative(root, p).split(path.sep).join('/'))
    .filter((name) => !EXCLUDE.some((re) => re.test(name)))
    .sort()
}

export function readDicts(dir = LOCALES_DIR): Dicts {
  const dicts: Dicts = {}
  if (!existsSync(dir)) return dicts
  for (const lng of readdirSync(dir).filter((d) => statSync(path.join(dir, d)).isDirectory()).sort()) {
    dicts[lng] = {}
    for (const f of readdirSync(path.join(dir, lng)).filter((f) => f.endsWith('.json'))) {
      dicts[lng][f.slice(0, -5)] = JSON.parse(readFileSync(path.join(dir, lng, f), 'utf8'))
    }
  }
  return dicts
}



export interface LintResult {
  problems: Problem[]
  violations: Violation[]
}

export function lintRepo({ root = ROOT, localesDir = LOCALES_DIR }: { root?: string; localesDir?: string } = {}): LintResult {
  const problems: Problem[] = []
  const violations: Violation[] = []
  const used: UsedKey[] = []
  const dynamic: { ns: string; key: string }[] = []
  for (const name of listFiles(root)) {
    const r = scanFile(name, readFileSync(path.join(root, name), 'utf8'))
    used.push(...r.used)
    dynamic.push(...r.dynamic)
    problems.push(...r.problems)
    violations.push(...r.violations)
  }
  problems.push(...checkJapanese(violations))
  const dicts = readDicts(localesDir)
  problems.push(...checkDicts(dicts))
  problems.push(...checkUsage(dicts, used, dynamic))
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

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exit(report(lintRepo()))
}
