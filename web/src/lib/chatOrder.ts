import type { ChatEvent } from '@shared/types'

export function chatOrder(events: readonly ChatEvent[]): ChatEvent[] {
  const ordered: ChatEvent[] = []
  const choices: ChatEvent[] = []
  let start = 0
  let lastText = -1
  for (let i = 0; i <= events.length; i++) {
    const event = events[i]
    if (event?.type === 'assistant') lastText = i
    if (event?.type === 'assistant' || event?.type === 'tool') continue

    for (let j = start; j < i; j++) {
      const item = events[j]
      if (j < lastText && item.type === 'tool' && item.show?.pick) choices.push(item)
      else ordered.push(item)
      if (j === lastText) ordered.push(...choices)
    }
    choices.length = 0
    if (event) ordered.push(event)
    start = i + 1
    lastText = -1
  }
  return ordered
}
