import fs from 'node:fs/promises'
import path from 'node:path'
import { AppError } from './errors'
import { PROJECTS_DIR } from './paths'

/**
 * `mkdir -p` that never brings a deleted video back.
 *
 * A job outlives the request that started it, so it can write its result into a
 * video that was deleted in the meantime. `mkdir -p` would then rebuild the
 * whole path, the video's own directory included, and leave a folder with one
 * stray file in it. Below a video's directory this creates only what lies under
 * it, one level at a time, so a missing video directory fails (`project_gone`)
 * instead. Anywhere else it is an ordinary `mkdir -p`.
 *
 * A video's directory is made once, by `createProjectDir`.
 */
export async function ensureDir(dir: string): Promise<void> {
  const rel = path.relative(PROJECTS_DIR, path.resolve(dir))
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    await fs.mkdir(dir, { recursive: true })
    return
  }
  const [id, ...below] = rel.split(path.sep)
  let current = path.join(PROJECTS_DIR, id)
  try {
    if (below.length === 0) await fs.access(current)
    for (const part of below) {
      current = path.join(current, part)
      try { await fs.mkdir(current) } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new AppError('project_gone', 'Video not found.', 404, { cause: err })
    throw err
  }
}

/** Whether `err` says the video was deleted under a write. */
export function isProjectGone(err: unknown): boolean {
  return err instanceof AppError && err.code === 'project_gone'
}
