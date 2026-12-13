import fs from 'node:fs'
import path from 'node:path'
import { resolveCommand } from './which'

/** Resolve npm's Node shim without passing user prompts through cmd.exe. */
export function cliLaunch(command: string, args: string[]): { command: string; args: string[] } {
  if (process.platform !== 'win32') return { command, args }
  const resolved = resolveCommand(command)
  if (!resolved) return { command, args }
  if (/\.[cm]?js$/i.test(resolved)) return { command: process.execPath, args: [resolved, ...args] }
  if (!/\.cmd$/i.test(resolved)) return { command: resolved, args }
  const shim = fs.readFileSync(resolved, 'utf8')
  const script = shim.match(/"%dp0%[\\/]([^"\r\n]+\.[cm]?js)"/i)?.[1]
  if (!script) throw new Error('Cannot resolve the Node CLI .cmd shim. Set LLM_CLI_COMMAND to a .mjs or .js path.')
  const entry = path.resolve(path.dirname(resolved), script)
  return { command: process.execPath, args: [entry, ...args] }
}
