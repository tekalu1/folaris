import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const libs = join(root, 'node_modules', 'three', 'examples', 'jsm', 'libs')
const out = join(root, 'video', 'public', 'three')

const THREE_LIB_COPIES = [
  [join(libs, 'draco', 'gltf'), join(out, 'draco')],
  [join(libs, 'basis'), join(out, 'basis')],
]

function copyThreeLibs() {
  for (const [from, to] of THREE_LIB_COPIES) {
    if (!existsSync(from)) continue
    rmSync(to, { recursive: true, force: true })
    mkdirSync(dirname(to), { recursive: true })
    cpSync(from, to, { recursive: true })
  }
}

export function threeLibs() {
  return { name: 'three-libs', buildStart() { copyThreeLibs() } }
}