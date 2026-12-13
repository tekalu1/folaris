import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import ts from 'ts5'

// All exemptions live here. Parsing literals also leaves comments alone:
// developer notes are not application strings.
const exclusions = [
  /\.(test|spec)\.[cm]?[jt]sx?$/, // tests exercise multilingual inputs
  /\/(__tests__|__fixtures__|fixtures)\//, // test cases and sample data
]
const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u
const files = execFileSync('git', [
  'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'server', 'web', 'shared',
], { encoding: 'utf8' })
let failures = 0
for (const file of files.split('\0')) {
  if (!/\.(?:[cm]?[jt]sx?|json|css|html|svg)$/.test(file) || exclusions.some(re => re.test(file)) || !existsSync(file)) continue
  const text = readFileSync(file, 'utf8')
  function report(line: number) {
    console.error(file + ':' + (line + 1) + ': Japanese text in a source literal')
    failures++
  }

  if (/\.(?:css|html|svg)$/.test(file)) {
    // Match comments before quoted values, keeping comment markers inside strings.
    const tokens = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g
    for (const match of text.matchAll(tokens)) {
      if (/^['"]/.test(match[0]) && japanese.test(match[0])) report(text.slice(0, match.index).split('\n').length - 1)
    }
    continue
  }
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
  function visit(node: ts.Node) {
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node) || ts.isJsxText(node)) && japanese.test(node.text)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
      report(line)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}
if (failures) process.exitCode = 1
