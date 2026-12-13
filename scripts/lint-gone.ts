import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'ts5'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export interface GoneName {
  name: string
  why: string
}
export interface GoneField {
  owner: string
  fields: string[]
  why: string
}


export const GONE_NAMES: GoneName[] = [
  { name: 'TrackObject', why: 'Use clip properties' },
  { name: 'NewProjectScreen', why: 'Use the new work dialog' },
  { name: 'totalSeconds', why: 'Include trailing clips in duration' },
  { name: 'CANVAS', why: 'Use canvasOf' },
  { name: 'CaptionPlace', why: 'Use the clip text style' },
  { name: 'XINEMA_FONT_FAMILY', why: 'Use the clip text style' },
  { name: 'OBJECT_2D_SHAPES', why: 'Use generated object artwork' },
  { name: 'OBJECT_3D_SHAPES', why: 'Use generated object artwork' },
  { name: 'ObjectShape', why: 'Use generated object artwork' },
  { name: 'OBJECT_COLORS', why: 'Use generated object artwork' },
  { name: 'ObjectColor', why: 'Use generated object artwork' },
  { name: 'shapesOf', why: 'Use generated object artwork' },
  { name: 'FLAT_PATH', why: 'Use generated object artwork' },
  { name: 'objectColor', why: 'Use generated object artwork' },
  { name: 'SolidShape', why: 'Use generated object artwork' },
  { name: 'shapePicture', why: 'Use generated object artwork' },
  { name: 'OBJECT_ESTIMATE_USD', why: 'Object pricing changed' },
  { name: 'svgPaths', why: 'Use normalized paths' },
  { name: 'svgDocument', why: 'Use normalized paths' },
  { name: 'MAX_SVG_PATHS', why: 'Use normalized paths' },
  { name: 'solidFaces', why: 'Use GLB models' },
  { name: 'SolidFace', why: 'Use GLB models' },
  { name: 'legacySolid', why: 'Use GLB models' },
  { name: 'LegacySolid', why: 'Use GLB models' },
  { name: 'settlePrevious', why: 'Restore through version history' },
  { name: 'dropIfUnused', why: 'Restore through version history' },
  { name: 'undoRemoveScene', why: 'Restore through version history' },
  { name: 'settlePicture', why: 'Restore through version history' },
  { name: 'restoreSong', why: 'Restore through version history' },
]

export const GONE_KEYS: GoneName[] = [
  { name: 'gallery.sample.studio', why: 'Use the new work dialog' },
  { name: 'gallery.sample.short', why: 'Use the new work dialog' },
  { name: 'gallery.sample.kindStudio', why: 'Use the new work dialog' },
  { name: 'planDocs.brief.shape', why: 'Use the new work dialog' },
  { name: 'pencil.voLine', why: 'Edit narration in scene rows' },
  { name: 'planDocs.brief.row.shape', why: 'Use project format' },
  { name: 'studio.shape', why: 'Use generated object artwork' },
  { name: 'studio.color', why: 'Use generated object artwork' },
  { name: 'studio.objectPick', why: 'Use generated object artwork' },
  { name: 'studio.objectShape', why: 'Use generated object artwork' },
  { name: 'studio.objectColor', why: 'Use generated object artwork' },
  { name: 'studio.objectCost', why: 'Object pricing changed' },
  { name: 'chat.revert', why: 'Restore through version history' },
  { name: 'chat.keep', why: 'Restore through version history' },
  { name: 'chat.reverted', why: 'Restore through version history' },
  { name: 'chat.kept', why: 'Restore through version history' },
  { name: 'studio.objectUndo', why: 'Restore through version history' },
  { name: 'studio.sceneUndo', why: 'Restore through version history' },
  { name: 'images.revert', why: 'Restore through version history' },
  { name: 'images.keep', why: 'Restore through version history' },
  { name: 'music.restore', why: 'Restore through version history' },
]

export const GONE_TEXTS: GoneName[] = [
  { name: 'Explainer short', why: 'Use short video labels' },
]

export const GONE_FIELDS: GoneField[] = [
  { owner: 'AssetItem', fields: ['previous'], why: 'Restore through version history' },
  { owner: 'AssetsBody', fields: ['removedMusic'], why: 'Restore through version history' },
  { owner: 'ObjectArt', fields: ['parts'], why: 'Use GLB models' },
  { owner: 'Track', fields: ['fromSec', 'toSec', 'file', 'text', 'object'], why: 'Use clip properties' },
  { owner: 'ClipObject', fields: ['x', 'y', 'size'], why: 'Use clip properties' },
  { owner: 'ClipObject', fields: ['shape', 'color'], why: 'Use generated object artwork' },
  { owner: 'BeatSpec', fields: ['motion'], why: 'Use width keyframes' },
  { owner: 'Beat', fields: ['motion'], why: 'Use width keyframes' },
]


export interface Hit {
  file: string
  line: number
  name: string
  why: string
}

function namesOf(type: ts.Type): Set<string> {
  const names = new Set<string>()
  const seen = new Set<ts.Type>()
  const add = (t: ts.Type) => {
    if (seen.has(t)) return
    seen.add(t)
    if (t.isUnionOrIntersection()) for (const m of t.types) add(m)
    const symbol = t.getSymbol()
    if (symbol) names.add(symbol.getName())
    if (t.aliasSymbol) {
      names.add(t.aliasSymbol.getName())
      for (const arg of t.aliasTypeArguments ?? []) add(arg)
    }
  }
  add(type)
  return names
}

export function scanProgram(program: ts.Program, root: string = ROOT): Hit[] {
  const checker = program.getTypeChecker()
  const hits: Hit[] = []
  const fieldMap = new Map<string, GoneField[]>()
  for (const g of GONE_FIELDS) for (const f of g.fields) fieldMap.set(f, [...(fieldMap.get(f) ?? []), g])
  const nameMap = new Map(GONE_NAMES.map((g) => [g.name, g]))
  const keyOf = (text: string) => GONE_KEYS.find((g) => text === g.name || text.startsWith(`${g.name}.`))
  for (const source of program.getSourceFiles()) {
    if (source.isDeclarationFile) continue
    const rel = path.relative(root, source.fileName).split(path.sep).join('/')
    if (rel.startsWith('..') || rel.startsWith('node_modules/') || rel.includes('/node_modules/')) continue
    const push = (node: ts.Node, name: string, why: string) => {
      const line = ts.getLineAndCharacterOfPosition(source, node.getStart(source)).line + 1
      hits.push({ file: rel, line, name, why })
    }
    const ownerHit = (type: ts.Type | undefined, field: string, node: ts.Node) => {
      const gone = fieldMap.get(field)
      if (!gone || !type) return
      const names = namesOf(type)
      for (const g of gone) if (names.has(g.owner)) push(node, `${g.owner}.${field}`, g.why)
    }
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node)) {
        const g = nameMap.get(node.text)
        if (g) push(node, g.name, g.why)
      }
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)) {
        const g = keyOf(node.text)
        if (g) push(node, g.name, g.why)
      }
      if (ts.isPropertyAccessExpression(node)) ownerHit(checker.getTypeAtLocation(node.expression), node.name.text, node.name)
      else if (ts.isObjectLiteralExpression(node)) {
        const type = checker.getContextualType(node)
        for (const prop of node.properties) {
          if (!prop.name || !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) continue
          ownerHit(type, prop.name.text, prop.name)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return hits
}

export function loadProgram(root: string = ROOT): ts.Program {
  const configPath = path.join(root, 'tsconfig.json')
  if (!existsSync(configPath)) throw new Error(`Missing tsconfig.json: ${configPath}`)
  const read = ts.readConfigFile(configPath, ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, root)
  return ts.createProgram({ rootNames: parsed.fileNames, options: { ...parsed.options, noEmit: true } })
}

export function scanDictionaries(root: string = ROOT): Hit[] {
  const hits: Hit[] = []
  for (const lang of ['en']) {
    const file = `web/src/i18n/locales/${lang}/ui.json`
    const full = path.join(root, file)
    if (!existsSync(full)) continue
    const text = readFileSync(full, 'utf8')
    const lines = text.split(/\r?\n/)
    const walk = (value: unknown, trail: string[]) => {
      if (typeof value === 'string') {
        for (const g of GONE_TEXTS) {
          if (value.includes(g.name)) hits.push({ file, line: Math.max(1, lines.findIndex((l) => l.includes(g.name)) + 1), name: g.name, why: g.why })
        }
        return
      }
      if (typeof value !== 'object' || value === null) return
      for (const [key, child] of Object.entries(value)) {
        const at = [...trail, key]
        const g = GONE_KEYS.find((x) => at.join('.') === x.name)
        if (g) hits.push({ file, line: Math.max(1, lines.findIndex((l) => l.includes(`"${key}"`)) + 1), name: g.name, why: g.why })
        else walk(child, at)
      }
    }
    walk(JSON.parse(text), [])
  }
  return hits
}

export function lintRepo({ root = ROOT }: { root?: string } = {}): Hit[] {
  return [...scanProgram(loadProgram(root), root), ...scanDictionaries(root)]
}


export function report(hits: Hit[], log: (s: string) => void = console.log): number {
  for (const h of hits) log(`${h.file}:${h.line}  [gone]  ${h.name}  ${h.why}`)
  log(hits.length ? `${hits.length} problems` : 'No problems')
  return hits.length ? 1 : 0
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exit(report(lintRepo()))
}
