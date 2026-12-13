import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { expect, it } from 'vitest'
import { resolveCommand } from './command'

it.skipIf(process.platform !== 'win32')('passes spaced paths, newlines and shell syntax as literal arguments', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts CLI '))
  try {
    await fs.writeFile(path.join(dir, 'echo.mjs'), 'console.log(JSON.stringify(process.argv.slice(2)))')
    const shim = path.join(dir, 'echo.cmd')
    await fs.writeFile(shim, '@echo off\nnode "%dp0%\\echo.mjs" %*\n')
    const args = ['two words', 'Japanese\nSecond line', '" & echo injected | %PATH%']
    const launch = resolveCommand(shim, args)
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(launch.command, launch.args, { windowsHide: true })
      let text = ''
      child.stdout.on('data', (chunk) => { text += chunk })
      child.on('error', reject)
      child.on('exit', (code) => code === 0 ? resolve(text) : reject(new Error(`exit ${code}`)))
    })
    expect(JSON.parse(output)).toEqual(args)
  } finally { await fs.rm(dir, { recursive: true, force: true }) }
})
