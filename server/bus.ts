import { EventEmitter } from 'node:events'
import type { ChatEvent, ProjectEvent } from '../shared/types'

/**
 * One in-process bus for everything the screens watch.
 *
 * Two channels: a project's stage rail (`project:<id>`) and a chat's messages
 * (`chat:<id>`). The chat stream listens to both, because a tool call shows up
 * as a message *and* moves the rail, and a screen that got one without the
 * other would be lying for as long as it took the next poll to arrive.
 */
export const bus = new EventEmitter()
bus.setMaxListeners(0)

export function projectKey(projectId: string): string {
  return `project:${projectId}`
}

export function chatKey(chatId: string): string {
  return `chat:${chatId}`
}

export function emitProjectEvent(projectId: string, event: ProjectEvent): void {
  bus.emit(projectKey(projectId), event)
}

export function emitChatEvent(chatId: string, event: ChatEvent): void {
  bus.emit(chatKey(chatId), event)
}
