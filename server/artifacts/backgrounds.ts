import crypto from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import type { Beat } from '../../shared/types'
import { projectFile } from '../lib/paths'

const hashes = new Map<string, { stamp: string; hash: string }>()

/** Also recognize older projects that saved identical downloads under different names. */
export async function identifyBackgrounds(projectId: string, beats: Beat[]): Promise<Beat[]> {
  const files = [...new Set(beats.filter(b => b.asset?.status === 'ready').map(b => b.asset.file).filter((f): f is string => !!f))]
  const found = new Map<string, string>()
  for (const file of files) {
    try {
      const absolute = projectFile(projectId, file)
      const stat = await fs.stat(absolute)
      const stamp = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`
      let hash = hashes.get(absolute)?.stamp === stamp ? hashes.get(absolute)!.hash : undefined
      if (!hash) {
        const digest = crypto.createHash('sha256')
        for await (const chunk of createReadStream(absolute)) digest.update(chunk)
        hash = digest.digest('hex')
        if (hashes.size >= 1000) hashes.delete(hashes.keys().next().value!)
        hashes.set(absolute, { stamp, hash })
      }
      found.set(file, hash)
    } catch { /* Missing media still uses the usual placeholder/error handling. */ }
  }
  return beats.map(beat => ({ ...beat, asset: { ...beat.asset, contentHash: found.get(beat.asset?.file ?? '') } }))
}
