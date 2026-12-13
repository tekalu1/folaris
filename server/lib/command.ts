import path from 'node:path'
import { cliLaunch } from './cli-launch'

/** Run JS entries and Windows npm shims through Node, keeping arguments literal. */
export function resolveCommand(command: string, args: string[]): {
  command: string
  args: string[]
} {
  if (path.isAbsolute(command) && /\.[cm]?js$/i.test(command)) {
    return { command: process.execPath, args: [command, ...args] }
  }
  return cliLaunch(command, args)
}
