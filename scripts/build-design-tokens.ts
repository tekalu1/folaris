import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderTokensCss, tokenOutputFileName } from '../web/src/design/render-tokens.ts'


const output = fileURLToPath(new URL(`../web/src/design/${tokenOutputFileName}`, import.meta.url))
const css = renderTokensCss()

if (process.argv.includes('--check')) {
  const current = readFileSync(output, 'utf8')
  if (current !== css) {
    console.error(`${output} is out of date. Run: pnpm tokens`)
    process.exit(1)
  }
} else {
  writeFileSync(output, css, 'utf8')
}
