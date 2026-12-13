import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { STORE_WRITES, WRITE_EXCEPTIONS, scanWrites } from './lint-writes'

function hitsOf(files: Record<string, string>) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'lint-writes-'))
  try {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
      writeFileSync(path.join(root, name), text)
    }
    return scanWrites(root).map((h) => `${h.file}:${h.line} ${h.name}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const STORE = "export async function saveArtifact() {}\nexport async function updateArtifact() {}\nexport async function deleteArtifact() {}\nexport async function purgeVersion() {}\nexport async function deleteProject() {}\nexport async function writeStartError() {}\nexport async function readArtifact() {}\n"

describe("writes outside operations", () => {
  it("documents exceptions", () => {
    for (const x of WRITE_EXCEPTIONS) expect(x.why).not.toBe('')
    expect(STORE_WRITES.length).toBeGreaterThan(0)
  })

  it("limits writes to authorized modules", () => {
    const hits = hitsOf({
      'server/artifacts/store.ts': STORE,
      'server/artifacts/index.ts': "export * from './store'\n",
      'server/artifacts/migrate.ts': "import { saveArtifact } from './store'\n",
      'server/projects/create.ts': "import { deleteProject } from '../artifacts'\n",
      'server/ops/make.ts': "import { saveArtifact } from '../artifacts/store'\n",
      'server/tools/tool.ts': "import { updateArtifact } from '../artifacts/store'\n",
      'server/history/ledger.ts': "import { purgeVersion } from '../artifacts/store'\n",
      'server/runs/run.ts': "import { readArtifact, saveArtifact } from '../artifacts/store'\n",
      'server/runs/read.ts': "import { readArtifact } from '../artifacts/store'\n",
      'server/runs/type.ts': "import type { saveArtifact } from '../artifacts/store'\n",
      'server/runs/ns.ts': "import * as store from '../artifacts/store'\nstore.saveArtifact()\n",
      'server/runs/dyn.ts': "const s = await import('../artifacts/store')\n",
      'server/runs/run.test.ts': "import { saveArtifact } from '../artifacts/store'\n",
    })
    expect(hits).toEqual([
      'server/runs/dyn.ts:1 import()',
      'server/runs/ns.ts:2 saveArtifact',
      'server/runs/run.ts:1 saveArtifact',
    ])
  })

  it("has no untracked mutations", () => {
    expect(scanWrites()).toEqual([])
  })
})
