import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { writeAtomic } from './atomic-write'

it('keeps the saved version while Windows temporarily denies replacement', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-atomic-'))
  const file = path.join(directory, 'saved.json')
  await fs.writeFile(file, 'old')
  const rename = fs.rename
  const spy = vi.spyOn(fs, 'rename').mockImplementationOnce(async () => {
    expect(await fs.readFile(file, 'utf8')).toBe('old')
    throw Object.assign(new Error('busy'), { code: 'EPERM' })
  }).mockImplementation(rename)
  try {
    await writeAtomic(file, 'new')
    expect(await fs.readFile(file, 'utf8')).toBe('new')
    expect(spy).toHaveBeenCalledTimes(2)
    expect(await fs.readdir(directory)).toEqual(['saved.json'])
  } finally { spy.mockRestore(); await fs.rm(directory, { recursive: true, force: true }) }
})

it('survives a burst of denials instead of giving up inside one scheduler tick of reads', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-atomic-'))
  const file = path.join(directory, 'saved.json')
  await fs.writeFile(file, 'old')
  const rename = fs.rename
  let failures = 0
  const spy = vi.spyOn(fs, 'rename').mockImplementation(async (...args) => {
    if (failures < 6) {
      failures += 1
      throw Object.assign(new Error('busy'), { code: 'EPERM' })
    }
    return rename(...args)
  })
  try {
    await writeAtomic(file, 'new')
    expect(await fs.readFile(file, 'utf8')).toBe('new')
    expect(failures).toBe(6)
    expect(await fs.readdir(directory)).toEqual(['saved.json'])
  } finally { spy.mockRestore(); await fs.rm(directory, { recursive: true, force: true }) }
})
