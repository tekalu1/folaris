import fs from 'node:fs/promises'
import path from 'node:path'
import type { Chat, ChatEvent } from '../../shared/types'
import { listProjectIds, touchProject } from '../artifacts/store'
import { emitChatEvent } from '../bus'
import { activity } from '../lib/activity'
import { writeAtomic } from '../lib/atomic-write'
import { newId } from '../lib/beats'
import { notFound } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { ensureDir } from '../lib/ensure-dir'
import { isMissingFile, readJsonOrNull } from '../lib/read-json'

/**
 * Chats live next to the artifacts: `chats/<id>.json` for the chat itself and
 * `chats/<id>.events.jsonl` for what was said in it.
 *
 * The jsonl file is the screen's source of truth, not the agent's session.
 * An agent may be restarted, replaced or run out of context; the transcript
 * the user is looking at must survive all three, so it is written here first
 * and the agent's own memory is treated as a cache.
 */

function chatFile(projectId: string, chatId: string): string {
  return projectFile(projectId, path.join('chats', `${chatId}.json`))
}

function eventsFile(projectId: string, chatId: string): string {
  return projectFile(projectId, path.join('chats', `${chatId}.events.jsonl`))
}

/** A chat outlives the turn that saves it: a cancelled run must not drop a title or session. */
function saveChat(chat: Chat): Promise<void> {
  return activity.exit(() => writeAtomic(chatFile(chat.projectId, chat.id), JSON.stringify(chat, null, 2)))
}

/* ------------------------------------------------------------------ chats */

export const UNTITLED_CHAT = 'New chat'

export async function createChat(projectId: string, title?: string): Promise<Chat> {
  const now = new Date().toISOString()
  const chat: Chat = {
    id: newId('c'),
    projectId,
    title: title?.trim() || UNTITLED_CHAT,
    createdAt: now,
    updatedAt: now,
  }
  await saveChat(chat)
  chatIndex.set(chat.id, projectId)
  await touchProject(projectId)
  return chat
}

export async function readChat(projectId: string, chatId: string): Promise<Chat | null> {
  // `null` only when there is no such file; a read that failed is thrown, not
  return readJsonOrNull<Chat>(chatFile(projectId, chatId))
}

export async function listChats(projectId: string): Promise<Chat[]> {
  let entries: string[]
  try {
    entries = await fs.readdir(projectFile(projectId, 'chats'))
  } catch (err) {
    if (isMissingFile(err)) return []
    throw err
  }
  const out: Chat[] = []
  for (const name of entries) {
    const match = /^(.+)\.json$/.exec(name)
    if (!match || name.endsWith('.events.jsonl')) continue
    const chat = await readChat(projectId, match[1])
    if (chat) out.push(chat)
  }
  out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
  return out
}

/** A background timestamp update must not overwrite a new title or session. */
const chatWrites = new Map<string, Promise<void>>()

export function updateChat(
  projectId: string,
  chatId: string,
  patch: Partial<Pick<Chat, 'title' | 'agentSessionId'>>,
): Promise<Chat> {

  const key = `${projectId}:${chatId}`
  const previous = chatWrites.get(key) ?? Promise.resolve()
  const next = previous.then(async () => {
    const chat = await readChat(projectId, chatId)
    if (!chat) throw notFound('This chat')
    const updated: Chat = { ...chat, ...patch, updatedAt: new Date().toISOString() }
    await saveChat(updated)
    return updated
  })
  // Keep the queue usable after a failed write without hiding the caller's error.
  const settled = next.then(() => {}, () => {})
  chatWrites.set(key, settled)
  void settled.then(() => { if (chatWrites.get(key) === settled) chatWrites.delete(key) })
  return next
}

/**
 * `/api/chats/:chatId/…` has no project in the path, so the chat has to be
 * found. One `stat` per project is cheap and the answer is cached, which keeps
 * the URL short without a second index file to keep in sync.
 */
const chatIndex = new Map<string, string>()

export async function resolveChat(chatId: string): Promise<Chat> {
  // Ids are made by `newId`; anything else (`..%2F..`) is no chat, and never a path.
  if (!/^[A-Za-z0-9_-]+$/.test(chatId)) throw notFound('This chat')

  const cached = chatIndex.get(chatId)
  if (cached) {
    const chat = await readChat(cached, chatId)
    if (chat) return chat
    chatIndex.delete(chatId)
  }
  // A video whose chat could not be read may be the one that has it: if no
  let failure: unknown
  for (const projectId of await listProjectIds()) {
    let chat: Chat | null
    try {
      chat = await readChat(projectId, chatId)
    } catch (err) {
      failure ??= err
      continue
    }
    if (chat) {
      chatIndex.set(chatId, projectId)
      return chat
    }
  }
  if (failure !== undefined) throw failure
  throw notFound('This chat')
}

/* ----------------------------------------------------------------- events */

/**
 * Appends one event and puts it on the bus.
 *
 * Assistant deltas reuse the same id on purpose: the file grows by a line per
 * delta, and `readEvents` collapses them, so a reader that joins late sees the
 * finished message while a reader that was there all along saw it arrive.
 */
const eventWrites = new Map<string, Promise<ChatEvent>>()

export function appendEvent(projectId: string, chatId: string, event: ChatEvent): Promise<ChatEvent> {
  const key = `${projectId}:${chatId}`
  const previous = eventWrites.get(key) ?? Promise.resolve()
  const next = previous.then(() => writeEvent(projectId, chatId, event))
  eventWrites.set(key, next)
  void next.finally(() => { if (eventWrites.get(key) === next) eventWrites.delete(key) })
  return next
}

async function writeEvent(
  projectId: string,
  chatId: string,
  event: ChatEvent,
): Promise<ChatEvent> {
  try {
    {
      const file = eventsFile(projectId, chatId)
      await ensureDir(path.dirname(file))
      await fs.appendFile(file, `${JSON.stringify(event)}\n`)
    }
  } catch (err) {
    // Several callers fire this without awaiting — a tool narrating itself
    // must not be able to take the process down because a chat was deleted
    // while it was still talking.
    // eslint-disable-next-line no-console
    console.error(`[chat] ${chatId} could not be recorded`, err)
  }
  emitChatEvent(chatId, event)
  void touchChat(projectId, chatId)
  return event
}

async function touchChat(projectId: string, chatId: string): Promise<void> {
  try {
    await updateChat(projectId, chatId, {})
    await touchProject(projectId)
  } catch {
    /* a chat that vanished mid-turn is not worth failing the turn for */
  }
}

/** Every event, with deltas of the same id collapsed onto the last one. */
export async function readEvents(projectId: string, chatId: string): Promise<ChatEvent[]> {
  let raw: string
  try {
    raw = await fs.readFile(eventsFile(projectId, chatId), 'utf8')
  } catch (err) {
    // No file yet is an empty chat. A file that could not be read is not: an
    // empty list would show the user a chat with everything they said gone.
    if (isMissingFile(err)) return []
    throw err
  }
  const order: string[] = []
  const byId = new Map<string, ChatEvent>()
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let event: ChatEvent
    try {
      event = JSON.parse(line) as ChatEvent
    } catch {
      continue
    }
    if (!byId.has(event.id)) order.push(event.id)
    byId.set(event.id, event)
  }
  return order.map((id) => byId.get(id)!).filter((e): e is ChatEvent => e !== undefined)
}

export function newEventId(): string {
  return newId('e')
}

export function nowIso(): string {
  return new Date().toISOString()
}
