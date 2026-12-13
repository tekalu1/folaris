import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { ChatEvent, ChatStreamEvent, ProjectEvent } from '../../shared/types'
import { projectStatus } from '../artifacts/index'
import { bus, chatKey, projectKey } from '../bus'
import { createChat, listChats, readEvents, resolveChat } from '../chat/store'
import { cancelTurn, isTurnRunning, sendTurn } from '../chat/turn'
import { AppError } from '../lib/errors'
import { parseMarks } from '../marks/shape'
import { jsonBody } from './body'
import { currentUser, userOf } from '../local-user'

export const chatRoutes = new Hono()

chatRoutes.get('/projects/:id/chats', async (c) => c.json(await listChats(c.req.param('id'))))

chatRoutes.post('/projects/:id/chats', async (c) => {
  const body = await jsonBody(c)
  const title = typeof body.title === 'string' ? body.title : undefined
  return c.json(await createChat(c.req.param('id'), title), 201)
})

chatRoutes.get('/chats/:chatId', async (c) => c.json(await resolveChat(c.req.param('chatId'))))

chatRoutes.get('/chats/:chatId/events', async (c) => {
  const chat = await resolveChat(c.req.param('chatId'))
  return c.json(await readEvents(chat.projectId, chat.id))
})

/**
 * 202, never 200: the turn is only starting. What it does arrives on the
 * stream, which is also where a reader that joined late catches up from.
 */
chatRoutes.post('/chats/:chatId/send', async (c) => {
  const chat = await resolveChat(c.req.param('chatId'))
  const body = await jsonBody(c)
  const attachments = body.attachments ?? []
  if (typeof body.text !== 'string') {
    throw new AppError('empty_message', 'Enter a message first.')
  }
  if (!Array.isArray(attachments) || !attachments.every((id): id is string => typeof id === 'string')) {
    throw new AppError('bad_input', 'Invalid attachment format.')
  }
  await sendTurn(chat, body.text, userOf(c), attachments, parseMarks(body.marks), body.pick, { auto: body.auto === true, shortView: body.shortView === true || c.req.header('x-studio-view') === 'short' })
  return c.json({ ok: true, chatId: chat.id }, 202)
})

chatRoutes.post('/chats/:chatId/cancel', async (c) => {
  const chat = await resolveChat(c.req.param('chatId'))
  const stopped = await cancelTurn(chat)
  return c.json({ ok: true, stopped })
})

/**
 * The chat's live feed. It listens on two channels because a tool call is one
 * event in the chat *and* a move on the stage rail; a screen given one without
 * the other would be wrong until something else happened.
 */
chatRoutes.get('/chats/:chatId/stream', async (c) => {
  const chat = await resolveChat(c.req.param('chatId'))
  const viewer = userOf(c).id

  return streamSSE(c, async (stream) => {
    let closed = false
    const pending: ChatStreamEvent[] = []
    let flushing: Promise<void> = Promise.resolve()

    const send = (event: ChatStreamEvent): void => {
      pending.push(event)
      flushing = flushing.then(async () => {
        const next = pending.shift()
        if (!next || closed) return
        const name = next.type === 'status' || next.type === 'artifact' ? next.type : 'message'
        await stream.writeSSE({ event: name, data: JSON.stringify(next) })
      })
    }

    const onChat = (event: ChatEvent): void => send(event)
    const onProject = (event: ProjectEvent): void => {
      if (event.type === 'status' || event.type === 'artifact') send(event)
    }
    bus.on(chatKey(chat.id), onChat)
    bus.on(projectKey(chat.projectId), onProject)
    const off = (): void => {
      bus.off(chatKey(chat.id), onChat)
      bus.off(projectKey(chat.projectId), onProject)
    }
    stream.onAbort(() => {
      closed = true
      off()
    })

    // A client that reconnects gets the transcript and the rail before
    // anything new arrives, so it never has to guess what it missed.
    for (const event of await readEvents(chat.projectId, chat.id)) send(event)
    send({ type: 'status', status: await projectStatus(chat.projectId) })

    while (!closed) {
      await stream.sleep(15_000)
      if (closed) break
      // Signed out or switched off since the stream was opened: it ends here.
      if ((await currentUser(c))?.id !== viewer) break
      await stream.writeSSE({ event: 'ping', data: JSON.stringify({ running: isTurnRunning(chat.id) }) })
    }
    off()
  })
})
