import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs/promises'
import path from 'node:path'
import { ensureDir } from '../lib/ensure-dir'
import { projectFile } from '../lib/paths'
import { writeAtomic } from '../lib/atomic-write'
import type { ChangeRecord, HistoryState } from './types'


const chains = new Map<string, Promise<unknown>>()
const held = new AsyncLocalStorage<Set<string>>()

export function withLedgerLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const inside = held.getStore()
  if (inside?.has(projectId)) return fn()
  const prev = chains.get(projectId) ?? Promise.resolve()
  const next = prev.then(
    () => held.run(new Set([projectId]), fn),
    () => held.run(new Set([projectId]), fn),
  )
  chains.set(
    projectId,
    next.catch(() => undefined),
  )
  return next
}

function logPath(projectId: string): string {
  return projectFile(projectId, path.join('changes', 'log.jsonl'))
}

function statePath(projectId: string): string {
  return projectFile(projectId, path.join('changes', 'state.json'))
}

const EMPTY_STATE: HistoryState = { baseline: {}, undo: [], redo: [] }

/* ------------------------------------------------------------------- DB rows */


/* ------------------------------------------------------------------ reading */

export async function readChanges(projectId: string): Promise<ChangeRecord[]> {

  let raw: string
  try {
    raw = await fs.readFile(logPath(projectId), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  return raw
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as ChangeRecord)
    .sort((a, b) => a.seq - b.seq)
}

export async function readState(projectId: string): Promise<HistoryState> {

  try {
    return { ...EMPTY_STATE, ...(JSON.parse(await fs.readFile(statePath(projectId), 'utf8')) as HistoryState) }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ...EMPTY_STATE, undo: [], redo: [] }
    throw err
  }
}

export async function writeState(projectId: string, state: HistoryState): Promise<void> {

  const file = statePath(projectId)
  await ensureDir(path.dirname(file))
  await writeAtomic(file, JSON.stringify(state, null, 2))
}

/* ------------------------------------------------------------------ writing */

export async function appendChange(
  projectId: string,
  change: Omit<ChangeRecord, 'seq' | 'at'> & { at?: string },
): Promise<ChangeRecord> {
  const at = change.at ?? new Date().toISOString()
  return withLedgerLock(projectId, async () => {

    const all = await readChanges(projectId)
    const record: ChangeRecord = { ...change, at, seq: (all[all.length - 1]?.seq ?? 0) + 1 }
    const file = logPath(projectId)
    await ensureDir(path.dirname(file))
    await fs.appendFile(file, `${JSON.stringify(record)}\n`)
    return record
  })
}

export async function updateChange(
  projectId: string,
  seq: number,
  patch: Pick<ChangeRecord, 'after' | 'ops' | 'summary'>,
): Promise<void> {
  await withLedgerLock(projectId, async () => {

    const all = await readChanges(projectId)
    const next = all.map((row) => (row.seq === seq ? { ...row, ...patch } : row))
    const file = logPath(projectId)
    await writeAtomic(file, `${next.map((row) => JSON.stringify(row)).join('\n')}\n`)
  })
}

export async function dropChanges(projectId: string, keepSeqs: number[]): Promise<void> {
  await withLedgerLock(projectId, async () => {

    const all = await readChanges(projectId)
    const kept = all.filter((row) => keepSeqs.includes(row.seq))
    const file = logPath(projectId)
    await ensureDir(path.dirname(file))
    await writeAtomic(file, kept.length ? `${kept.map((row) => JSON.stringify(row)).join('\n')}\n` : '')
  })
}


