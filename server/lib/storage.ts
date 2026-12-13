import fs from 'node:fs/promises'
import path from 'node:path'
import { DATA_DIR, projectDir } from './paths'

export interface StorageUsage {
  availableBytes: number | null
  usedBytes: number | null
}

async function directoryBytes(dir: string): Promise<number> {
  let bytes = 0
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    try {
      if (entry.isDirectory()) bytes += await directoryBytes(file)
      else if (entry.isFile()) bytes += (await fs.stat(file)).size
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  return bytes
}

const sizes = new Map<string, { until: number; pending: Promise<number> }>()

export function invalidateProjectBytes(id: string): void {
  sizes.delete(id)
}

export function projectBytes(id: string): Promise<number> {
  const cached = sizes.get(id)
  if (cached && cached.until > Date.now()) return cached.pending
  const pending = directoryBytes(projectDir(id)).catch((error: NodeJS.ErrnoException) => {
    if (sizes.get(id)?.pending === pending) sizes.delete(id)
    if (error.code === 'ENOENT') return 0
    throw error
  })
  sizes.set(id, { until: Date.now() + 600_000, pending })
  return pending
}

let expiresAt = 0
let pending: Promise<StorageUsage> | undefined

/** Cache recursive usage scans; concurrent health probes share the same scan. */
export function storageUsage(): Promise<StorageUsage> {
  if (!pending || Date.now() >= expiresAt) {
    expiresAt = Date.now() + 30_000
    pending = (async () => {
      await fs.mkdir(DATA_DIR, { recursive: true })
      const [capacity, used] = await Promise.allSettled([fs.statfs(DATA_DIR), directoryBytes(DATA_DIR)])
      return {
        availableBytes: capacity.status === 'fulfilled' ? capacity.value.bavail * capacity.value.bsize : null,
        usedBytes: used.status === 'fulfilled' ? used.value : null,
      }
    })().catch(() => ({ availableBytes: null, usedBytes: null }))
  }
  return pending
}
