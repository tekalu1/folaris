
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'ts5'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const SCAN_DIRS = ['web/src']
const EXT = new Set(['.ts', '.tsx', '.css'])
export const MODULE_DIR = 'web/src/ui/parts/motion/'
const EXCLUDE = [/\.test\.tsx?$/, /^web\/src\/design\/(tokens\.ts|render-tokens\.ts|tokens\.generated\.css)$/]

export type Kind = 'motion-import' | 'tailwind-motion' | 'style-motion' | 'waapi' | 'css-transition' | 'css-animation' | 'css-keyframes' | 'timing-literal'

export const REASON: Record<Kind, string> = {
  'motion-import': 'Use Presence, Morph or Pressable',
  'tailwind-motion': 'Use motion primitives for Tailwind transitions',
  'style-motion': 'Move style animation into a motion primitive',
  waapi: 'Use a motion primitive instead of animate()',
  'css-transition': 'Move transitions into motion primitives',
  'css-animation': 'Move animations into motion primitives',
  'css-keyframes': 'Use shared motion primitives for keyframes',
  'timing-literal': 'Read timing from design tokens',
}

export interface Violation {
  file: string
  line: number
  kind: Kind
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

const inModule = (name: string) => name.startsWith(MODULE_DIR)


const IGNORE_MARK = /motion-ignore\b\s*:?\s*(.*?)\s*(?:\*\/)?\s*$/

function readMarks(name: string, text: string): { ignored: (line: number) => boolean; problems: Problem[] } {
  const problems: Problem[] = []
  const marks = new Set<number>()
  const lines = text.split('\n')
  lines.forEach((body, index) => {
    const at = body.indexOf('motion-ignore')
    if (at === -1) return
    if (!/\/\/|\/\*|^\s*\*/.test(body.slice(0, at))) return
    const reason = (IGNORE_MARK.exec(body.slice(at))?.[1] ?? '').trim()
    if (!reason) problems.push({ rule: 'ignore-reason', file: name, line: index + 1, message: 'motion-ignore requires a reason' })
    marks.add(index + 1)
  })
  const onlyComment = (ln: number) => /^\s*(\/\/|\/\*|\*)/.test(lines[ln - 1] ?? '')
  return { ignored: (ln) => marks.has(ln) || (marks.has(ln - 1) && onlyComment(ln - 1)), problems }
}


const MOTION_PACKAGE = /^(motion|framer-motion)(\/|$)/

const CLASS_MOTION = /(?:^|:)(?:transition(?:-(?!none$)\S*)?|duration-\S*|delay-\S*|ease-\S*|animate-(?!none$)\S*|\[(?:transition|animation)[-a-z]*:\S*)$/

const STYLE_MOTION_PROPS = new Set([
  'transition',
  'transitionProperty',
  'transitionDuration',
  'transitionTimingFunction',
  'transitionDelay',
  'transitionBehavior',
  'animation',
  'animationName',
  'animationDuration',
  'animationTimingFunction',
  'animationDelay',
  'animationIterationCount',
  'animationDirection',
  'animationFillMode',
  'animationPlayState',
  'animationComposition',
  'animationTimeline',
  'animationRange',
])

const TIMING_KEYS = new Set(['duration', 'delay', 'stiffness', 'damping', 'mass', 'bounce', 'visualDuration', 'restDelta', 'restSpeed', 'staggerChildren', 'delayChildren', 'repeatDelay', 'times'])

const camel = (key: string) => key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())

const isNumber = (node: ts.Expression): boolean => ts.isNumericLiteral(node) || (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand))

/* ==================== TypeScript / TSX ==================== */

function scanTs(name: string, text: string): { violations: Violation[]; problems: Problem[] } {
  const kind = name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.ESNext, true, kind)
  const { ignored, problems } = readMarks(name, text)
  const violations: Violation[] = []
  const inside = inModule(name)
  const push = (node: ts.Node, k: Kind, body: string) => {
    const line = ts.getLineAndCharacterOfPosition(source, node.getStart()).line + 1
    if (ignored(line)) return
    violations.push({ file: name, line, kind: k, text: body.replace(/\s+/g, ' ').trim().slice(0, 80) })
  }
  const checkClasses = (node: ts.Node, body: string) => {
    const hit = body.split(/\s+/).find((word) => CLASS_MOTION.test(word))
    if (hit) push(node, 'tailwind-motion', hit)
  }
  const propName = (n: ts.PropertyName): string | null => (ts.isIdentifier(n) || ts.isStringLiteral(n) ? camel(n.text) : null)
  const visit = (node: ts.Node) => {
    if (inside) {
      if (ts.isPropertyAssignment(node)) {
        const key = propName(node.name)
        if (key && TIMING_KEYS.has(key) && isNumber(node.initializer)) push(node, 'timing-literal', node.getText())
        if (key === 'ease' && ts.isArrayLiteralExpression(node.initializer)) push(node, 'timing-literal', node.getText())
      }
    } else {
      const moduleSpecifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier : undefined
      if (moduleSpecifier && ts.isStringLiteral(moduleSpecifier) && MOTION_PACKAGE.test(moduleSpecifier.text)) push(node, 'motion-import', moduleSpecifier.text)
      if (ts.isCallExpression(node)) {
        const first = node.arguments[0]
        const dynamic = node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require')
        if (dynamic && first && ts.isStringLiteral(first) && MOTION_PACKAGE.test(first.text)) push(node, 'motion-import', first.text)
        if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'animate' && node.arguments.length > 0) push(node, 'waapi', node.expression.getText())
      }
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        const parent = node.parent
        const skip = ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isLiteralTypeNode(parent)
        if (!skip) checkClasses(node, node.text)
      } else if (ts.isTemplateExpression(node)) {
        checkClasses(node, node.head.text)
        for (const span of node.templateSpans) checkClasses(node, span.literal.text)
      }
      if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
        const key = propName(node.name)
        if (key && STYLE_MOTION_PROPS.has(key)) push(node, 'style-motion', node.getText())
      }
      // el.style.transition = '…'
      if (ts.isPropertyAccessExpression(node) && STYLE_MOTION_PROPS.has(node.name.text) && /(^|\.)style$/.test(node.expression.getText())) push(node, 'style-motion', node.getText())
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { violations, problems }
}

/* ==================== CSS ==================== */

function scanCss(name: string, text: string): { violations: Violation[]; problems: Problem[] } {
  const { ignored, problems } = readMarks(name, text)
  const violations: Violation[] = []
  if (inModule(name)) return { violations, problems }
  const code = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const add = (pos: number, k: Kind, body: string) => {
    const line = 1 + (code.slice(0, pos).match(/\n/g)?.length ?? 0)
    if (!ignored(line)) violations.push({ file: name, line, kind: k, text: body.replace(/\s+/g, ' ').trim().slice(0, 80) })
  }
  for (const m of code.matchAll(/(?<![\w-])(transition|animation)(?:-[a-z-]+)?\s*:([^;}]*)/g)) {
    if (m[2].trim() !== 'none') add(m.index ?? 0, m[1] === 'transition' ? 'css-transition' : 'css-animation', m[0])
  }
  for (const m of code.matchAll(/@keyframes\s+[\w-]+|(?<![\w])--animate-[\w-]+\s*:/g)) add(m.index ?? 0, 'css-keyframes', m[0])
  for (const m of code.matchAll(/@apply\s+([^;}]*)/g)) {
    const hit = m[1].split(/\s+/).find((word) => CLASS_MOTION.test(word))
    if (hit) add(m.index ?? 0, 'tailwind-motion', hit)
  }
  return { violations, problems }
}


export function scanFile(name: string, text: string): { violations: Violation[]; problems: Problem[] } {
  return name.endsWith('.css') ? scanCss(name, text) : scanTs(name, text)
}


export function checkOutside(items: Violation[]): Problem[] {
  const byFile = new Map<string, Violation[]>()
  for (const it of items) byFile.set(it.file, [...(byFile.get(it.file) ?? []), it])
  return [...byFile.keys()].sort().map((file) => {
    const mine = byFile.get(file) ?? []
    const reasons = [...new Set(mine.map((it) => REASON[it.kind]))]
    return {
      rule: 'motion-outside',
      file,
      line: mine[0]?.line ?? 0,
      message: `Motion outside web/src/ui/parts/motion (${mine.length}) ${reasons.join(' / ')}`,
      where: mine.slice(0, 20).map((it) => `${it.file}:${it.line}  [${it.kind}]  ${it.text}`),
      whereNote: mine.length > 20 ? 'First examples' : '',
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

function listFiles(root: string): string[] {
  return SCAN_DIRS.flatMap((d) => walk(path.join(root, d)))
    .map((p) => path.relative(root, p).split(path.sep).join('/'))
    .filter((name) => !EXCLUDE.some((re) => re.test(name)))
    .sort()
}

export interface LintResult {
  problems: Problem[]
  outside: Violation[]
}

export function lintRepo({ root = ROOT }: { root?: string } = {}): LintResult {
  const problems: Problem[] = []
  const outside: Violation[] = []
  for (const name of listFiles(root)) {
    const r = scanFile(name, readFileSync(path.join(root, name), 'utf8'))
    problems.push(...r.problems)
    if (inModule(name)) {
      for (const v of r.violations) problems.push({ rule: v.kind, file: v.file, line: v.line, message: `${REASON[v.kind]}（${v.text}）` })
    } else outside.push(...r.violations)
  }
  problems.push(...checkOutside(outside))
  return { problems, outside }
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
