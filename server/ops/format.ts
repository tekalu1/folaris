import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { FORMATS, formatLabel } from '../../shared/style'
import type { AssetItem, AssetsBody, BriefBody, Format } from '../../shared/types'
import { readArtifact, updateArtifact } from '../artifacts/index'
import { cropToFormat } from '../lib/crop'
import { projectFile } from '../lib/paths'
import { sniffImageExt } from '../lib/sniff'
import { invalidateProjectBytes } from '../lib/storage'
import { runTool } from '../tools/context'
import { briefOf, oneAtATime } from './common'
import { defineOp } from './registry'

async function recrop(projectId: string, file: string, format: Format): Promise<string | undefined> {
  let bytes: Buffer
  try {
    bytes = await fs.readFile(projectFile(projectId, file))
  } catch {
    return undefined
  }
  const out = projectFile(projectId, `assets/${crypto.randomUUID()}.png`)
  await cropToFormat(bytes, out, 'image/jpeg', format)
  const head = await fs.open(out, 'r')
  const probe = Buffer.alloc(12)
  await head.read(probe, 0, 12, 0)
  await head.close()
  const ext = sniffImageExt(probe)
  if (!ext || ext === '.png') return path.relative(projectFile(projectId, '.'), out).replace(/\\/g, '/')
  const renamed = out.replace(/\.png$/, ext)
  await fs.rename(out, renamed)
  return path.relative(projectFile(projectId, '.'), renamed).replace(/\\/g, '/')
}

async function setFormat(projectId: string, format: Format): Promise<{ version: number; recropped: number; sameAsBefore: boolean; body: BriefBody }> {
  const before = await briefOf(projectId)
  const sameAsBefore = (before.format ?? '9:16') === format
  if (sameAsBefore) return { version: (await readArtifact(projectId, 'brief'))!.version, recropped: 0, sameAsBefore, body: before }

  const saved = await updateArtifact(projectId, 'brief', { tool: 'set_format' }, (latest) => ({ ...latest!, format }))

  const assets = await readArtifact(projectId, 'assets')
  const made = new Map<string, string>()
  for (const item of Object.values(assets?.body.items ?? {})) {
    if (item.status !== 'ready' || !item.file || item.mediaType === 'video' || made.has(item.file)) continue
    const next = await recrop(projectId, item.file, format)
    if (next) made.set(item.file, next)
  }
  if (made.size) {
    await updateArtifact(projectId, 'assets', { tool: 'set_format' }, (current) => {
      const items: Record<string, AssetItem> = { ...current?.items }
      for (const [id, item] of Object.entries(items)) {
        const next = made.get(item.file)
        if (!next || item.status !== 'ready') continue
        items[id] = { ...item, file: next }
      }
      const body: AssetsBody = { ...current, items }
      return body
    })
  }
  invalidateProjectBytes(projectId)
  return { version: saved.version, recropped: made.size, sameAsBefore, body: saved.body }
}

export const formatOps = [
  defineOp({
    id: 'format.set',
    http: { method: 'POST', path: '/projects/:id/format', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Change aspect ratio (9:16, 16:9, 1:1 or 4:5) and recrop images without generation or cost.',
    description:
      'Original images are retained for history.undo. Use images.generate with beatIds only where needed. Charges apply per image.',
    input: z.object({
      format: z.enum(FORMATS as [Format, ...Format[]]).describe('9:16 / 16:9 / 1:1 / 4:5'),
    }),
    example: { format: '16:9' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      return runTool(ctx, ctx.tool, args, 'Changing format…', () => oneAtATime(id, async () => {
        const made = await setFormat(id, args.format)
        const label = made.sameAsBefore ? 'Format unchanged' : `${formatLabel(args.format)} selected`
        const summary = made.sameAsBefore ? label : `${label} (images recropped: ${made.recropped})`
        return {
          result: { ok: true as const, kind: 'brief', version: made.version, summary, format: args.format, recropped: made.recropped },
          label,
          detail: made.sameAsBefore ? undefined : `Images recropped: ${made.recropped} total`,
          refs: [{ kind: 'brief' as const, version: made.version }],
          logged: { kind: 'brief' as const, to: made.version, summary },
        }
      }))
    },
  }),
]

