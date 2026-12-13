
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/

function isSafeId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID.test(value)
}

export function newRowId(
  raw: string | undefined,
  taken: Set<string>,
  next: (taken: Set<string>) => string,
  aliases: Map<string, string>,
): string {
  if (isSafeId(raw) && !taken.has(raw)) {
    taken.add(raw)
    return raw
  }
  const id = next(taken)
  taken.add(id)
  if (typeof raw === 'string' && raw && raw !== id) aliases.set(raw, id)
  return id
}

export function resolveId(id: string, aliases: Map<string, string>): string {
  return aliases.get(id) ?? id
}
