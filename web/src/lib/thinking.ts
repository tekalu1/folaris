import type { ChatEvent } from '../types'

export interface ThinkingLine {
  label?: string
  waiting?: boolean
  startedAt?: string
}

function runningTool(events: ChatEvent[]): Extract<ChatEvent, { type: 'tool' }> | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event.type !== 'tool') continue
    return event.status === 'running' ? event : null
  }
  return null
}

export function thinkingLine(
  events: ChatEvent[],
  running: boolean,
  turnStartedAt?: string | null,
  waiting = false,
): ThinkingLine | null {
  if (!running) return null
  const last = events[events.length - 1]
  if (last?.type === 'assistant' && !last.final) return null
  const tool = runningTool(events)
  if (tool && tool === last) return null
  return { ...(tool ? { label: tool.label } : { waiting }), startedAt: turnStartedAt ?? last?.at }
}
