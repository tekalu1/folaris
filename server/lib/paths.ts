import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppError } from './errors'

/** Repository root of this app (the directory holding package.json). */
export const APP_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
)

export const DATA_DIR = process.env.FOLARIS_DATA_DIR
  ? path.resolve(process.env.FOLARIS_DATA_DIR)
  : path.join(APP_ROOT, 'data')

export const PROJECTS_DIR = path.join(DATA_DIR, 'projects')

export const FONTS_DIR = path.join(APP_ROOT, 'video', 'public', 'fonts')

/** Whether `id` can name a video at all (a folder called anything else under `projects/` is not one). */
export function isProjectId(id: string): boolean {
  return /^[a-zA-Z0-9_-]+$/.test(id)
}

export function projectDir(id: string): string {
  if (!isProjectId(id)) throw new AppError('bad_path', 'Invalid project path.', 400)
  return path.join(PROJECTS_DIR, id)
}

export function projectFile(id: string, rel: string): string {
  const dir = projectDir(id)
  const abs = path.resolve(dir, rel)
  // Never let a stored path escape the project directory.
  if (abs !== dir && !abs.startsWith(dir + path.sep)) {
    throw new Error(`path escapes project dir: ${rel}`)
  }
  if (abs !== dir && path.relative(dir, abs).split(path.sep).some((part) => part.startsWith('.'))) {
    throw new AppError('bad_path', 'Invalid file name.', 400)
  }
  return abs
}
