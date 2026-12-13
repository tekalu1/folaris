import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { resolveCommand } from './command'

it('runs a JS CLI with spaces in its path and passes prompt characters literally', async () => {
  const entry = path.join(os.tmpdir(), `shorts-command-${randomUUID()} with spaces.mjs`)
  const args = ['Custom instruction "quoted" & | < > %PATH% $() `text`', 'line one\nline two']
  try {
    await fs.writeFile(entry, 'console.log(JSON.stringify(process.argv.slice(2)))')
    const launch = resolveCommand(entry, args)
    const { stdout } = await promisify(execFile)(launch.command, launch.args, { windowsHide: true })
    expect(JSON.parse(stdout)).toEqual(args)
  } finally {
    await fs.rm(entry, { force: true })
  }
})
