import type { ArtifactKind } from '../../shared/types'

export type VersionMap = Partial<Record<ArtifactKind, number>>

export interface OpNote {
  opId: string
  tool: string
  input: Record<string, unknown>
  summary: string
}

export interface ChangeRecord {
  seq: number
  at: string
  actor: 'person' | 'ai'
  groupKey: string
  chatId?: string
  turnStartedAt?: number
  kind: 'edit' | 'undo' | 'redo' | 'restore'
  targetSeq?: number
  ops: OpNote[]
  summary: string
  before: VersionMap
  after: VersionMap
  kept: string[]
}

export interface StackEntry {
  actionLabel?: string
  seq: number
  at: string
  label: string
  summary: string
  before: VersionMap
  after: VersionMap
}

export interface HistoryState {
  baseline: VersionMap
  undo: StackEntry[]
  redo: StackEntry[]
  openGroup?: { key: string; seq: number }
}
