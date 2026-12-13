import { spawn } from 'node:child_process'
import { resolveCommand } from './command'
import { AppError } from './errors'

/** No shell: search text and URLs are literal arguments, never commands. */
export function mediaCommand(command: string, args: string[], signal?: AbortSignal, timeout = 120_000): Promise<string> {
  const launch = resolveCommand(command, args)
  return new Promise((resolve, reject) => {
    const child = spawn(launch.command, launch.args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal })
    let stdout = '', stderr = ''
    let expired = false
    const timer = setTimeout(() => { expired = true; child.kill() }, timeout)
    child.stdout.on('data', chunk => { stdout += String(chunk); if (stdout.length > 8_000_000) child.kill() })
    child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-1200) })
    child.on('error', err => { clearTimeout(timer); reject(new AppError('media_command', `${command} could not run. Check the installation.`, 502, { cause: err })) })
    child.on('close', code => {
      clearTimeout(timer)
      if (code === 0) resolve(stdout)
      else reject(new AppError('media_download', expired ? 'Media request timed out. Try another result.' : `Could not fetch media.${stderr.slice(-350)}`, 502))
    })
  })
}
