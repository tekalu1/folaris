import { documentTurn } from '../local-agent/documents'
import type { UserRecord } from '../local-user'
import type { Chat, ChatEvent, Mark } from '../../shared/types'
import { STUDIO_OFFER_TOOL } from '../../shared/studio'
import { getBridge, projectContext } from '../local-agent/bridge'
import { AUTO_STOPPED_NOTE, autoPrompt } from '../local-agent/plan-request'
import { isStudioRequest } from '../local-agent/studio-request'
import { readArtifact } from '../artifacts/store'
import { promptWithAttachments } from '../attachments/prompt'
import { resolveAttachments } from '../attachments/store'
import { AppError, userMessageOf } from '../lib/errors'
import { promptWithMarks } from '../marks/prompt'
import { assertSettingsReady } from '../settings'
import { markTurn, unmarkTurn } from './active'
import { recordGroup } from '../history/record'
import { setBrief } from '../tools/brief'
import { assertShownMarks, pickedBrief, promptWithPick, resolvePick, shownIn } from './shown'
import { UNTITLED_CHAT, appendEvent, newEventId, nowIso, readEvents, updateChat } from './store'

/**
 * One turn of a conversation.
 *
 * `send` answers 202 and the turn runs on: a turn calls tools that take
 * minutes, and a request that waited for it would time out somewhere between
 * the browser and the reverse proxy. Everything the turn produces reaches the
 * screen through the events file and the SSE stream, so the answer to "what
 * happened" never depends on a request still being open.
 */

interface RunningTurn {
  shortView?: boolean
  /** Whose turn it is: a tool call is only ever matched against its own user's turns. */
  userId: string
  projectId: string
  chatId: string
  startedAt: number
  stop: AbortController
  auto?: boolean
}

const running = new Map<string, RunningTurn>()

function register(turn: RunningTurn): void {
  running.set(turn.chatId, turn)
  markTurn(turn.projectId, { chatId: turn.chatId, startedAt: new Date(turn.startedAt).toISOString() })
}

/** Forgets a turn, unless another has taken its chat's place since. */
function unregister(turn: RunningTurn): void {
  if (running.get(turn.chatId) !== turn) return
  running.delete(turn.chatId)
  unmarkTurn(turn.projectId, turn.chatId)
}

export function isTurnRunning(chatId: string): boolean {
  return running.has(chatId)
}

export async function stopAuto(chat: Chat): Promise<boolean> {
  const turn = running.get(chat.id)
  if (!turn?.auto) return false
  await endTurn(turn, { type: 'cancelled', id: newEventId(), at: nowIso(), auto: 'stop' })
  return true
}



/**
 * Ends a turn from this side: the agent and every tool it started are handed
 * the same signal, the turn stops counting as running, and the chat says why.
 */
async function endTurn(turn: RunningTurn, event: ChatEvent): Promise<void> {
  if (running.get(turn.chatId) !== turn) return
  turn.stop.abort()
  unregister(turn)
  await appendEvent(turn.projectId, turn.chatId, event)
}



export interface SendOptions {
  shortView?: boolean
  auto?: boolean
  quiet?: boolean
}

function titleFrom(message: string): string {
  const line = message.split('\n')[0].trim()
  return line.length > 24 ? `${line.slice(0, 24)}…` : line
}

export async function sendTurn(
  chat: Chat,
  text: string,
  user: UserRecord,
  attachmentIds: readonly string[] = [],
  marks: readonly Mark[] = [],
  rawPick?: unknown,
  options: SendOptions = {},
): Promise<void> {
  assertSettingsReady()
  const message = text.trim()
  const attachments = await resolveAttachments(chat.projectId, attachmentIds)
  const answersShown = rawPick != null || marks.some((mark) => mark.target.kind === 'shown')
  const shown = answersShown ? shownIn(await readEvents(chat.projectId, chat.id)) : []
  const pick = resolvePick(shown, rawPick)
  assertShownMarks(shown, marks)
  if (!message && !attachments.length && !marks.length && !pick) throw new AppError('empty_message', 'Enter a message.')
  const prev = running.get(chat.id)
  const autoStopped = prev?.auto === true && !options.auto
  if (prev && autoStopped) await endTurn(prev, { type: 'cancelled', id: newEventId(), at: nowIso(), auto: 'send' })
  // A trial account past its month is refused here. Otherwise a turn's worth
  // is held while it runs — what it costs is known only when it ends, and two
  // chats sent at once must not both start on the last cents — and the hold
  // becomes what the turn cost.

  // From here to the registration below there is no await, so two sends at
  // the same instant are decided one after the other.
  if (running.has(chat.id)) {
    throw new AppError('busy', 'Wait for the previous response to finish.', 409)
  }

  const bridge = getBridge()
  const stop = new AbortController()
  const turn: RunningTurn = {
    userId: user.id,
    projectId: chat.projectId,
    chatId: chat.id,
    shortView: options.shortView,
    startedAt: Date.now(),
    stop,
    ...(options.auto ? { auto: true } : {}),
  }
  // Registered before the first await, so a second send cannot slip in behind it.
  register(turn)
  const startedAt = new Date(turn.startedAt).toISOString()
  // Held for the whole turn: an agent process with a turn in it is never the
  // one stopped to make room for somebody else's. When there is no room the
  const done = (): void => {
    unregister(turn)
  }

  try {
    const filled = pickedBrief(shown, pick)
    if (filled) await recordGroup({ projectId: chat.projectId, tool: 'manual', chatId: chat.id, turnStartedAt: turn.startedAt }, { opId: 'brief.set', summary: 'Updated brief' }, () => setBrief({ projectId: chat.projectId, chatId: chat.id, by: 'chat', signal: turn.stop.signal }, { [filled.field]: filled.value }, { tool: 'manual', autoRefs: true }))
    await appendEvent(chat.projectId, chat.id, {
      type: 'user',
      id: newEventId(),
      at: nowIso(),
      text: message,
      ...(attachments.length ? { attachments } : {}),
      ...(marks.length ? { marks: [...marks] } : {}),
      ...(pick ? { pick } : {}),
      ...(options.auto ? { auto: true as const } : {}),
      ...(options.quiet ? { quiet: true as const } : {}),
    })

    if (chat.title === UNTITLED_CHAT && !options.quiet) {
      const said = message || pick?.name || marks.find((mark) => mark.comment)?.comment || attachments[0]?.name || (marks.length ? `Marks: ${marks.length} total` : '')
      await updateChat(chat.projectId, chat.id, { title: titleFrom(said) })
    }
    assertSettingsReady()
  } catch (err) {
    done()
    throw err
  }

  const sink = (event: ChatEvent): void => {
    void appendEvent(chat.projectId, chat.id, event)
  }

  const project = projectContext(chat.projectId, user.id)
  void (async () => {
    try {
      if (running.get(chat.id) === turn) markTurn(chat.projectId, { chatId: chat.id, startedAt })
      const sessionId = await bridge.ensureSession(chat, project)
      if (sessionId && sessionId !== chat.agentSessionId) {
        await updateChat(chat.projectId, chat.id, { agentSessionId: sessionId })
      }
      const said = promptWithPick(shown, message, pick)
      const handled = await documentTurn({
        userId: user.id, projectId: chat.projectId, chatId: chat.id, turnStartedAt: turn.startedAt,
        tool: 'document_script', signal: stop.signal,
      }, options.auto ? autoPrompt(said) : said, marks, sink)
      if (!handled) {
        const asked = await promptWithAttachments(chat.projectId, await promptWithMarks(chat.projectId, said, marks, shown), attachments)
        const prompt = options.auto ? autoPrompt(asked) : autoStopped ? `${AUTO_STOPPED_NOTE}\n\n${asked}` : asked
        await bridge.runTurn({ ...chat, agentSessionId: sessionId }, prompt, sink, stop.signal, project)
      }
      // Counted even for a turn that was stopped: what it spent is spent. A
      // turn whose cost the bridge could not tell counts as an unknown price.
      if (options.auto && !stop.signal.aborted && running.get(chat.id) === turn && (await readArtifact(chat.projectId, 'script'))) {
        sink({ type: 'tool', id: newEventId(), at: nowIso(), tool: 'auto', label: 'Ready for production', status: 'done', decided: [{ item: 'make' }] })
      }
      if (!stop.signal.aborted && running.get(chat.id) === turn && isStudioRequest(message) && ((await readArtifact(chat.projectId, 'beats'))?.body.beats.length ?? 0) > 0) {
        sink({ type: 'tool', id: newEventId(), at: nowIso(), tool: STUDIO_OFFER_TOOL, label: 'The storyboard uses text placeholders. Review the sequence before generating images.', status: 'done' })
      }
    } catch (err) {
      // A turn that failed part way may have spent, and how much is not known.
      // One that never left the line spent nothing.
      if (stop.signal.aborted) return
      sink({ type: 'error', id: newEventId(), at: nowIso(), text: userMessageOf(err) })
    } finally {
      done()
    }
  })()
}

export async function cancelTurn(chat: Chat): Promise<boolean> {
  const turn = running.get(chat.id)
  if (!turn) return false
  turn.stop.abort()
  unregister(turn)
  await appendEvent(chat.projectId, chat.id, {
    type: 'cancelled',
    id: newEventId(),
    at: nowIso(),
  })
  return true
}

