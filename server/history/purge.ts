import fs from 'node:fs/promises'
import type { ArtifactKind } from '../../shared/types'
import { ARTIFACT_KINDS } from '../../shared/types'
import { listHistory, purgeVersion, readArtifact, readHistory } from '../artifacts/store'
import { projectFile } from '../lib/paths'
import { dropChanges, readChanges, readState, withLedgerLock, writeState } from './ledger'
import { stateAt } from './apply'
import type { ChangeRecord, VersionMap } from './types'

const KEEP_CHANGES = 100
const KEEP_DAYS = 30

const DAY_MS = 86_400_000

export function keepWindow<T extends { at: string }>(
  changes: T[],
  now = Date.now(),
  limits: { keep: number; days: number } = { keep: KEEP_CHANGES, days: KEEP_DAYS },
): T[] {
  const cutoff = now - limits.days * DAY_MS
  const firstKept = Math.max(0, changes.length - limits.keep)
  return changes.filter((change, index) => index >= firstKept && Date.parse(change.at) >= cutoff)
}
function referenced(records: Pick<ChangeRecord, 'before' | 'after'>[], baseline: VersionMap): Set<string> {
  const out = new Set<string>()
  for (const [kind, version] of Object.entries(baseline) as [ArtifactKind, number][]) out.add(`${kind}:${version}`)
  for (const record of records) {
    for (const map of [record.before, record.after]) {
      for (const [kind, version] of Object.entries(map) as [ArtifactKind, number][]) if (version > 0) out.add(`${kind}:${version}`)
    }
  }
  return out
}

function stringsIn(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof value === 'string') out.add(value)
  else if (Array.isArray(value)) for (const item of value) stringsIn(item, out)
  else if (value && typeof value === 'object') for (const item of Object.values(value)) stringsIn(item, out)
  return out
}

export async function purgeOldChanges(projectId: string): Promise<void> {
  await withLedgerLock(projectId, async () => {
    const changes = await readChanges(projectId)
    const keep = keepWindow(changes)
    const drop = changes.filter((change) => !keep.includes(change))
    if (drop.length === 0) return

    const baseline = await stateAt(projectId, drop[drop.length - 1]!.seq)
    const dropped = new Set(drop.map((change) => change.seq))
    await dropChanges(projectId, keep.map((change) => change.seq))
    const state = await readState(projectId)
    state.baseline = baseline
    state.undo = state.undo.filter((entry) => !dropped.has(entry.seq))
    state.redo = state.redo.filter((entry) => !dropped.has(entry.seq))
    if (state.openGroup && dropped.has(state.openGroup.seq)) state.openGroup = undefined
    await writeState(projectId, state)

    const still = referenced(keep, baseline)
    const keptFiles = new Set<string>()
    for (const kind of ARTIFACT_KINDS) {
      const current = await readArtifact(projectId, kind)
      if (current) {
        still.add(`${kind}:${current.version}`)
        stringsIn(current.body, keptFiles)
      }
    }
    const candidates = new Set<string>()
    for (const kind of ARTIFACT_KINDS) {
      for (const version of await listHistory(projectId, kind)) {
        const body = await readHistory(projectId, kind, version)
        if (!body) continue
        if (still.has(`${kind}:${version}`)) {
          stringsIn(body.body, keptFiles)
          continue
        }
        stringsIn(body.body, candidates)
        await purgeVersion(projectId, kind, version)
      }
    }
    for (const file of candidates) {
      if (keptFiles.has(file) || /^[a-z]+:\/\//i.test(file)) continue
      const absolute = projectFile(projectId, file)
      const stat = await fs.stat(absolute).catch(() => null)
      if (stat?.isFile()) await fs.rm(absolute, { force: true })
    }
  })
}



