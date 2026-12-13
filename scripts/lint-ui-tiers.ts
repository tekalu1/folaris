import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'ts5'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const UI_DIR = 'web/src/ui/'
const TIERS = [
  { name: 'parts', dir: 'web/src/ui/parts/', level: 1 },
  { name: 'blocks', dir: 'web/src/ui/blocks/', level: 2 },
  { name: 'screens', dir: 'web/src/screens/', level: 3 },
] as const
type Tier = (typeof TIERS)[number]

const EXEMPT_FILES = ['web/src/main.tsx', 'web/src/App.tsx']
const EXEMPT_DIRS = ['web/src/video/']
const BUTTON_PART = 'web/src/ui/parts/Button.tsx'
const RAW_ELEMENTS = ['input', 'select', 'textarea']
const CONTROL_ROLES = ['textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab', 'menuitem']

export interface Problem {
  rule: string
  file: string
  line: number
  message: string
}
export type Files = Record<string, string>

const isTest = (name: string) => /\.test\.tsx?$/.test(name)
const isExempt = (name: string) => EXEMPT_FILES.includes(name) || EXEMPT_DIRS.some((d) => name.startsWith(d))
const tierOf = (p: string): Tier | null => TIERS.find((t) => (p + '/').startsWith(t.dir)) ?? null
const isOutside = (name: string) => name.endsWith('.tsx') && !isTest(name) && !tierOf(name) && !isExempt(name)

function resolveRelative(from: string, spec: string): string {
  return path.posix.normalize(path.posix.join(path.posix.dirname(from), spec.replace(/[?#].*$/, '')))
}


const unwrap = (e: ts.Expression): ts.Expression => {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression
  return e
}

function isDictionaryValue(expr: ts.Expression, consts: Map<string, ts.Expression[]>, seen = new Set<string>()): boolean {
  const e = unwrap(expr)
  if (ts.isCallExpression(e)) {
    const callee = e.expression
    return (ts.isIdentifier(callee) && callee.text === 't') || (ts.isPropertyAccessExpression(callee) && callee.name.text === 't')
  }
  if (ts.isConditionalExpression(e)) return isDictionaryValue(e.whenTrue, consts, seen) && isDictionaryValue(e.whenFalse, consts, seen)
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind
    if (op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken) return isDictionaryValue(e.left, consts, seen) && isDictionaryValue(e.right, consts, seen)
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return isDictionaryValue(e.right, consts, seen)
    return false
  }
  if (ts.isIdentifier(e)) {
    if (e.text === 'undefined') return false
    const inits = consts.get(e.text)
    if (!inits || seen.has(e.text)) return true
    seen.add(e.text)
    return inits.every((i) => isDictionaryValue(i, consts, new Set(seen)))
  }
  return ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)
}

function hasIconValue(a: ts.JsxAttribute): boolean {
  const init = a.initializer
  if (!init) return false
  if (ts.isStringLiteral(init)) return init.text.trim() !== ''
  if (!ts.isJsxExpression(init) || !init.expression) return false
  const e = unwrap(init.expression)
  if (e.kind === ts.SyntaxKind.NullKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return false
  if (ts.isIdentifier(e) && e.text === 'undefined') return false
  if (ts.isStringLiteralLike(e) && e.text.trim() === '') return false
  return true
}

function stringValue(a: ts.JsxAttribute | undefined): string | null {
  const init = a?.initializer
  if (!init) return null
  if (ts.isStringLiteral(init)) return init.text
  if (ts.isJsxExpression(init) && init.expression && ts.isStringLiteralLike(init.expression)) return init.expression.text
  return null
}

function nonEmptyChild(child: ts.JsxChild): boolean {
  if (ts.isJsxText(child)) return child.text.trim() !== ''
  if (ts.isJsxExpression(child)) return child.expression !== undefined
  return true
}

function lintTierFile(name: string, tier: Tier, text: string, problems: Problem[]): void {
  const tsx = name.endsWith('.tsx')
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.ESNext, true, tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const lineOf = (node: ts.Node) => ts.getLineAndCharacterOfPosition(source, node.getStart(source)).line + 1
  const push = (node: ts.Node, rule: string, message: string) => problems.push({ rule, file: name, line: lineOf(node), message })
  const jsx = tsx && !isTest(name)
  const buttonNames = new Set(['Button'])
  const consts = new Map<string, ts.Expression[]>()

  const checkImport = (node: ts.Node, spec: string) => {
    if (!spec.startsWith('.')) return
    const target = resolveRelative(name, spec)
    const to = tierOf(target)
    if (to && to.level > tier.level) push(node, 'tier-direction', `Move shared code below ${tier.name}. Invalid import ${spec}`)
  }

  const attrOf = (el: ts.JsxOpeningElement | ts.JsxSelfClosingElement, attrName: string) =>
    el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(source) === attrName)

  const checkElement = (el: ts.JsxOpeningElement | ts.JsxSelfClosingElement, children: readonly ts.JsxChild[]) => {
    const tag = ts.isIdentifier(el.tagName) ? el.tagName.text : null
    const intrinsic = tag !== null && /^[a-z]/.test(tag)
    const role = intrinsic ? stringValue(attrOf(el, 'role')) : null
    const raw = intrinsic && RAW_ELEMENTS.includes(tag) ? tag : null
    if (intrinsic && (tag === 'button' || role === 'button') && name !== BUTTON_PART) {
      push(el, 'raw-element', `Use Button from ${BUTTON_PART}`)
    } else if ((raw || (role && CONTROL_ROLES.includes(role))) && tier.name !== 'parts') {
      push(el, 'raw-element', `Use a primitive from web/src/ui/parts`)
    }
    if (tier.name !== 'parts') {
      const style = attrOf(el, 'style')
      if (style) push(style, 'style-attr', `Use token classes or primitive props`)
    }
    if (tag && buttonNames.has(tag)) {
      const icon = attrOf(el, 'icon')
      if (!icon || !hasIconValue(icon)) push(el, 'button-icon', `Button requires an icon`)
      if (!children.some(nonEmptyChild) && !attrOf(el, 'children')) {
        const label = attrOf(el, 'label')
        const init = label?.initializer
        const ok = init && ts.isJsxExpression(init) && init.expression !== undefined && isDictionaryValue(init.expression, consts)
        if (!ok) push(el, 'button-label', `Use a translated label for icon buttons`)
      }
    }
  }

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      if (ts.isStringLiteral(node.moduleSpecifier)) checkImport(node, node.moduleSpecifier.text)
      const named = node.importClause?.namedBindings
      if (named && ts.isNamedImports(named)) for (const el of named.elements) if ((el.propertyName ?? el.name).text === 'Button') buttonNames.add(el.name.text)
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      checkImport(node, node.moduleSpecifier.text)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      checkImport(node, node.arguments[0].text)
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      checkImport(node, node.argument.literal.text)
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      consts.set(node.name.text, [...(consts.get(node.name.text) ?? []), node.initializer])
    }
    ts.forEachChild(node, visit)
  }
  visit(source)

  if (jsx) {
    const walk = (node: ts.Node) => {
      if (ts.isJsxSelfClosingElement(node)) checkElement(node, [])
      else if (ts.isJsxOpeningElement(node) && ts.isJsxElement(node.parent)) checkElement(node, node.parent.children)
      ts.forEachChild(node, walk)
    }
    walk(source)
  }

  if (name === BUTTON_PART) {
    const prop = (n: string) => {
      let found: ts.PropertySignature | undefined
      const find = (node: ts.Node) => {
        if (ts.isPropertySignature(node) && ts.isIdentifier(node.name) && node.name.text === n && !found) found = node
        ts.forEachChild(node, find)
      }
      find(source)
      return found
    }
    const icon = prop('icon')
    if (!icon || icon.questionToken) problems.push({ rule: 'button-contract', file: name, line: icon ? lineOf(icon) : 1, message: `Button must require icon` })
    if (!prop('label')) problems.push({ rule: 'button-contract', file: name, line: 1, message: `Button must accept label` })
  }
}


export function lintTree(files: Files): Problem[] {
  const problems: Problem[] = []
  for (const name of Object.keys(files).sort()) {
    const tier = tierOf(name)
    if (!tier && name.startsWith(UI_DIR)) {
      problems.push({ rule: 'tier-place', file: name, line: 0, message: `Only parts and blocks belong under ui` })
    } else if (isOutside(name)) {
      problems.push({ rule: 'tier-place', file: name, line: 0, message: `Place components in parts, blocks or screens` })
    }
    if (tier) lintTierFile(name, tier, files[name], problems)
  }
  return problems
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue
    const p = path.join(dir, entry)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.tsx?$/.test(entry)) out.push(p)
  }
  return out
}

export function lintRepo({ root = ROOT }: { root?: string } = {}): Problem[] {
  const files: Files = {}
  for (const p of walk(path.join(root, 'web', 'src'))) files[path.relative(root, p).split(path.sep).join('/')] = readFileSync(p, 'utf8')
  return lintTree(files)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const problems = lintRepo()
  for (const p of problems) console.log(`${p.file}${p.line ? ':' + p.line : ''}  [${p.rule}]  ${p.message}`)
  console.log(problems.length ? `${problems.length} problems` : 'No problems')
  process.exit(problems.length ? 1 : 0)
}
