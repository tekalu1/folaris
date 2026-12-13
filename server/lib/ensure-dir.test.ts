import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-ensure-dir-'))
process.env.FOLARIS_DATA_DIR = dataDir
const { ensureDir, isProjectGone } = await import('./ensure-dir')
const { writeAtomic } = await import('./atomic-write')
const { projectDir, projectFile } = await import('./paths')

afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true })
})

const exists = (p: string) => fs.stat(p).then(() => true, () => false)

describe('below a video', () => {
  it('makes the folders under an existing video', async () => {
    await fs.mkdir(projectDir('p-here'), { recursive: true })
    await ensureDir(projectFile('p-here', 'assets/clips'))
    await ensureDir(projectFile('p-here', 'assets/clips')) // already there
    expect(await exists(projectFile('p-here', 'assets/clips'))).toBe(true)
  })

  it('does not bring a deleted video back, whatever is written into it', async () => {
    await expect(ensureDir(projectFile('p-gone', 'assets/clips'))).rejects.toSatisfy(isProjectGone)
    await expect(ensureDir(projectFile('p-gone', '.'))).rejects.toSatisfy(isProjectGone)
    await expect(writeAtomic(projectFile('p-gone', 'video.json'), '{}')).rejects.toSatisfy(isProjectGone)
    expect(await exists(projectDir('p-gone'))).toBe(false)
  })
})

it('is an ordinary mkdir -p anywhere else', async () => {
  const elsewhere = path.join(dataDir, 'users', 'deep', 'er')
  await ensureDir(elsewhere)
  expect(await exists(elsewhere)).toBe(true)
})
