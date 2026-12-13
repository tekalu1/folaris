import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'

/**
 * A video whose brief cannot be saved never came to exist: nothing it
 * started to write is left — not the directory, not the
 * record of the request. Here the brief fails after everything that can be
 * checked in advance has passed, which is the one way left to get there.
 */

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-create-'))
process.env.FOLARIS_DATA_DIR = dataDir
process.env.LLM_PROVIDER = 'mock'
process.env.IMAGE_PROVIDER = 'mock'
for (const name of ['OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'SONIOX_API_KEY', 'CEREBRAS_API_KEY']) {
  delete process.env[name]
}

const failing = vi.hoisted(() => ({ on: true }))
vi.mock('../tools/brief', async (original) => {
  const real = await original<typeof import('../tools/brief')>()
  return {
    ...real,
    setBrief: async (...args: Parameters<typeof real.setBrief>) => {
      if (failing.on) throw new Error('the disk is full')
      return real.setBrief(...args)
    },
  }
})

const { createVideo } = await import('./create')
const { LOCAL_USER } = await import('../local-user')

afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 3 })
})

const count = async (dir: string): Promise<number> => (await fs.readdir(path.join(dataDir, dir)).catch(() => [])).length

it('takes back the directory and the request record when the brief cannot be saved', async () => {
  const trial = LOCAL_USER
  for (let i = 0; i < 5; i++) {
    await expect(
      createVideo({ theme: 'Cannot save', start: true, requestId: `request-that-fails-${i}-0123` }, trial),
    ).rejects.toThrow('the disk is full')
  }
  expect(await count('projects')).toBe(0)
  expect(await count('create-requests')).toBe(0)

  // The same request, sent again once the brief can be saved, makes one video.
  failing.on = false
  const made = await createVideo({ theme: 'Cannot save', start: true, requestId: 'request-that-fails-0-0123' }, trial)
  expect(made.project.title).toBe('Cannot save')
  expect(await count('projects')).toBe(1)
  expect(await count('create-requests')).toBe(1)
})
