import fs from 'node:fs/promises'
import crypto from 'node:crypto'
import path from 'node:path'
import { abortableDelay, checkActivity } from './activity'
import { ensureDir } from './ensure-dir'

/** How long replaceFile keeps retrying a transient EPERM/EACCES/EBUSY (measured: a concurrent reader on Windows outlasts ~620 ms). */
const RETRY_WINDOW_MS = 2_000

/** Windows scanners/readers can briefly deny replacement; keep the old file. */
export async function replaceFile(source: string, destination: string): Promise<void> {
  const deadline = Date.now() + RETRY_WINDOW_MS
  for (let attempt = 0; ; attempt++) {
    checkActivity()
    try { await fs.rename(source, destination); return }
    catch (err) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
      const wait = Math.min(20 * 2 ** attempt, 250, deadline - Date.now())
      if (wait <= 0) throw err
      await abortableDelay(wait)
    }
  }
}
export async function writeAtomic(file: string, data: string): Promise<void> {
  await ensureDir(path.dirname(file))
  const temporary = `${file}.${crypto.randomUUID()}.tmp`
  try { await fs.writeFile(temporary, data); await replaceFile(temporary, file) }
  finally { await fs.rm(temporary, { force: true }).catch(() => undefined) }
}
