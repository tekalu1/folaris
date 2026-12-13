import fs from 'node:fs'
import path from 'node:path'

const IS_WINDOWS = process.platform === 'win32'

function canExecute(file: string): boolean {
  try {
    fs.accessSync(file, IS_WINDOWS ? fs.constants.F_OK : fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}


export function resolveCommand(command: string): string | null {
  if (!command) return null
  if (command.includes('/') || command.includes('\\')) return canExecute(command) ? path.resolve(command) : null
  const exts = IS_WINDOWS && !path.extname(command) ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';') : ['']
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue
    for (const ext of exts) {
      if (canExecute(path.join(dir, command + ext))) return path.join(dir, command + ext)
    }
  }
  return null
}
