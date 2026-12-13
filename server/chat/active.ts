
export interface ActiveTurn {
  chatId: string
  /** ISO timestamp. */
  startedAt: string
  /**
   * Sent, but waiting for room on the server (an agent process) before it
   * starts. Only that: never where it stands in the line or how many wait.
   */
  waiting?: true
}

const turns = new Map<string, Map<string, ActiveTurn>>()
const listeners: ((projectId: string) => void)[] = []

export function onTurnsChanged(fn: (projectId: string) => void): void {
  listeners.push(fn)
}

function changed(projectId: string): void {
  for (const fn of listeners) {
    try {
      fn(projectId)
    } catch {
      /* a broken listener must not fail a turn */
    }
  }
}

export function markTurn(projectId: string, turn: ActiveTurn): void {
  const byChat = turns.get(projectId) ?? new Map<string, ActiveTurn>()
  byChat.set(turn.chatId, turn)
  turns.set(projectId, byChat)
  changed(projectId)
}

export function unmarkTurn(projectId: string, chatId: string): void {
  const byChat = turns.get(projectId)
  if (!byChat?.delete(chatId)) return
  if (byChat.size === 0) turns.delete(projectId)
  changed(projectId)
}

/** The earliest turn running on this video, if any. */
export function activeTurnOf(projectId: string): ActiveTurn | undefined {
  const byChat = turns.get(projectId)
  if (!byChat) return undefined
  return [...byChat.values()].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1))[0]
}
