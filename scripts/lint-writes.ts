import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'ts5'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const STORE_WRITES = [
  'saveArtifact',
  'updateArtifact',
  'updateSceneParts',
  'deleteArtifact',
  'purgeVersion',
  'deleteProject',
  'writeStartError',
] as const

export const ALLOWED_PREFIXES = ['server/ops/', 'server/tools/', 'server/history/']

export const WRITE_EXCEPTIONS: { file: string; why: string }[] = [
  { file: 'server/artifacts/migrate.ts', why: 'Versioned migration' },
  { file: 'server/projects/create.ts', why: 'Initial project creation precedes history' },
  { file: 'server/artifacts/voice-format.ts', why: 'Automatic audio conversion on load' },
]

export interface Hit {
  file: string
  line: number
  name: string
}

const WRITES = new Set<string>(STORE_WRITES)

function sourceFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) sourceFiles(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) out.push(full)
  }
  return out
}

function storeTarget(file: string, specifier: string, root: string): boolean {
  if (!specifier.startsWith('.')) return false
  const stores = ['store.ts', 'store-db.ts', 'index.ts'].map((name) => path.normalize(path.join(root, 'server', 'artifacts', name)))
  const base = path.resolve(path.dirname(file), specifier)
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
    if (stores.includes(path.normalize(candidate))) return true
  }
  return false
}

function allowed(rel: string): boolean {
  return ALLOWED_PREFIXES.some((prefix) => rel.startsWith(prefix)) || WRITE_EXCEPTIONS.some((x) => x.file === rel)
}

export function scanWrites(root: string = ROOT): Hit[] {
  const hits: Hit[] = []
  for (const file of sourceFiles(path.join(root, 'server'))) {
    const rel = path.relative(root, file).split(path.sep).join('/')
    if (allowed(rel)) continue
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    const push = (node: ts.Node, name: string) => {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
      hits.push({ file: rel, line, name })
    }
    const namespace = new Set<string>()
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && storeTarget(file, node.moduleSpecifier.text, root)) {
        const clause = node.importClause
        if (clause && !clause.isTypeOnly) {
          if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
            for (const element of clause.namedBindings.elements) {
              if (element.isTypeOnly) continue
              const name = (element.propertyName ?? element.name).text
              if (WRITES.has(name)) push(element, name)
            }
          }
          if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) namespace.add(clause.namedBindings.name.text)
        }
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const arg = node.arguments[0]
        if (arg && ts.isStringLiteral(arg) && storeTarget(file, arg.text, root)) push(node, 'import()')
      }
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && namespace.has(node.expression.text) && WRITES.has(node.name.text)) {
        push(node, node.name.text)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return hits
}


export function report(hits: Hit[], log: (s: string) => void = console.log): number {
  for (const h of hits) log(`${h.file}:${h.line}  [writes]  ${h.name}  Write outside an operation`)
  log(hits.length ? `${hits.length} problems` : 'No problems')
  return hits.length ? 1 : 0
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exit(report(scanWrites()))
}
