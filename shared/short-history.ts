interface Row {
  seq: number
  targetSeq?: number
  kind: 'edit' | 'undo' | 'redo' | 'restore'
  shortEdit?: boolean
}

export function shortHistory(rows: readonly Row[]) {
  const allowed = new Set<number>()
  const seen = new Set<number>()
  let lastOutside = 0
  const restore = (seq: number) => seen.has(seq) && seq >= lastOutside
  for (const row of rows) {
    const target = row.targetSeq
    let ok = row.shortEdit
    if (row.kind !== 'edit') {
      ok = target !== undefined && (row.kind === 'restore' ? restore(target) : allowed.has(target))
    }
    if (ok) allowed.add(row.seq)
    else lastOutside = row.seq
    seen.add(row.seq)
  }
  return {
    change: (seq?: number) => seq !== undefined && allowed.has(seq),
    restore,
  }
}
