import type { BriefAsk, ChatEvent, Mark, Shown, ShownItem, ShownPick } from '../../shared/types'
import { AppError } from '../lib/errors'


export function shownIn(events: readonly ChatEvent[]): Shown[] {
  return events.flatMap((event) => (event.type === 'tool' && event.show ? [event.show] : []))
}

function itemOf(shown: readonly Shown[], show: string, n: number): { list: Shown; item: ShownItem } | undefined {
  const list = shown.find((s) => s.id === show)
  const item = list?.items.find((i) => i.n === n)
  return list && item ? { list, item } : undefined
}

export function shownWhere(shown: readonly Shown[], show: string, n: number): string {
  const found = itemOf(shown, show, n)
  if (!found) return `AI suggestion (show: ${show}) item ${n} (no longer in this chat)`
  const { list, item } = found
  return `AI suggestion “${list.title}”(show: ${list.id}) item ${item.n}“${item.name}”${item.file ? ` (${item.file})` : ''}`
}

export function resolvePick(shown: readonly Shown[], raw: unknown): ShownPick | undefined {
  if (raw === undefined || raw === null) return undefined
  const value = raw as { show?: unknown; n?: unknown }
  if (typeof value !== 'object' || typeof value.show !== 'string' || typeof value.n !== 'number') {
    throw new AppError('bad_input', 'Invalid selection.')
  }
  const found = itemOf(shown, value.show, value.n)
  if (!found) throw new AppError('bad_input', 'That option is missing from this chat.')
  if (!found.list.pick) throw new AppError('bad_input', 'This preview cannot be selected.')
  return { show: found.list.id, n: found.item.n, name: found.item.name }
}

export function assertShownMarks(shown: readonly Shown[], marks: readonly Mark[]): void {
  for (const { target } of marks) {
    if (target.kind === 'shown' && !itemOf(shown, target.show, target.item)) {
      throw new AppError('bad_input', 'The marked option is missing from this chat.')
    }
  }
}

const BRIEF_NAME: Record<BriefAsk, string> = { theme: 'Topic', audience: 'Audience', tone: 'Tone', look: 'Visual style' }

export function pickedBrief(shown: readonly Shown[], pick: ShownPick | undefined): { field: BriefAsk; value: string } | undefined {
  const field = pick && shown.find((s) => s.id === pick.show)?.brief
  return pick && field ? { field, value: pick.name } : undefined
}

export function promptWithPick(shown: readonly Shown[], message: string, pick: ShownPick | undefined): string {
  if (!pick) return message
  const filled = pickedBrief(shown, pick)
  const line = `[Selected] ${shownWhere(shown, pick.show, pick.n)} selected.${filled ? ` (Added to the brief under “${BRIEF_NAME[filled.field]}”)` : ''}`
  return message ? `${message}\n\n${line}` : line
}
