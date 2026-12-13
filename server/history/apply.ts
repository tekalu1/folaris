import type { ArtifactKind, ArtifactOf, ArtifactSet, ProducedBy } from '../../shared/types'
import { ARTIFACT_KINDS } from '../../shared/types'
import { deleteArtifact, readArtifact, readArtifacts, readHistory, saveArtifact } from '../artifacts/store'
import { readChanges, readState } from './ledger'
import type { VersionMap } from './types'

export function versionsOf(artifacts: ArtifactSet): VersionMap {
  const out: VersionMap = {}
  for (const kind of ARTIFACT_KINDS) {
    const version = artifacts[kind]?.version
    if (version) out[kind] = version
  }
  return out
}

function isLedgerKind(kind: ArtifactKind): boolean {
  return kind !== 'render'
}

export function pickLedger(map: VersionMap): VersionMap {
  const out: VersionMap = {}
  for (const [kind, version] of Object.entries(map) as [ArtifactKind, number][]) {
    if (isLedgerKind(kind)) out[kind] = version
  }
  return out
}

export async function readVersion<K extends ArtifactKind>(projectId: string, kind: K, version: number): Promise<ArtifactOf<K> | null> {
  if (!version) return null
  const current = await readArtifact(projectId, kind)
  if (current?.version === version) return current
  return readHistory(projectId, kind, version)
}

export async function stateAt(projectId: string, seq: number): Promise<VersionMap> {
  const state = await readState(projectId)
  const out: VersionMap = { ...state.baseline }
  for (const change of await readChanges(projectId)) {
    if (change.seq > seq) break
    for (const [kind, version] of Object.entries(change.after) as [ArtifactKind, number][]) {
      if (version > 0) out[kind] = version
      else delete out[kind]
    }
  }
  return out
}

export async function applyVersions(
  projectId: string,
  desired: VersionMap,
  producedBy: Omit<ProducedBy, 'at'>,
): Promise<VersionMap> {
  for (const [kind, version] of Object.entries(desired) as [ArtifactKind, number][]) {
    if (!isLedgerKind(kind)) continue
    const current = await readArtifact(projectId, kind)
    if (version > 0) {
      if (current?.version === version) continue
      const target = await readVersion(projectId, kind, version)
      if (!target) continue
      await saveArtifact(projectId, { kind, body: target.body, producedBy, rawInputs: target.inputs })
    } else if (current) {
      await deleteArtifact(projectId, kind)
    }
  }
  return versionsOf(await readArtifacts(projectId))
}
