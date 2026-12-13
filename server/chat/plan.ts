import type { UserRecord } from '../local-user'
import { BRIEF_ASKS, type Chat, type PlanMode } from '../../shared/types'
import { briefStyleDone, briefStyleOf } from '../../shared/brief-style'
import { ASK_NEXT_REQUEST, autoStartRequest, planRequest } from '../local-agent/plan-request'
import { studioRequest } from '../local-agent/studio-request'
import { clearStartError, readArtifact } from '../artifacts/store'
import { runningStages } from '../artifacts/running'
import { AppError, notFound } from '../lib/errors'
import { isRunActive, restoreRun } from '../runs/registry'
import { requireBrief } from '../tools/brief'
import { activeTurnOf } from './active'
import { appendEvent, createChat, listChats, newEventId, nowIso } from './store'
import { sendTurn, stopAuto } from './turn'

const PLAN_CHAT_TITLE = 'Plan and script'

const BUSY = 'Please wait for the AI to finish.'

export async function requestPlan(projectId: string, user: UserRecord, options: { quiet?: boolean } = {}): Promise<Chat> {
  const brief = await requireBrief(projectId)
  await assertIdle(projectId)
  const hasScenes = ((await readArtifact(projectId, 'beats'))?.body.beats.length ?? 0) > 0
  const chat = await planChat(projectId, user)
  const verified = (await readArtifact(projectId, 'research'))?.body.evidence
  await sendTurn(chat, verified ? 'Write the English script from the verified findings.' : planRequest(brief, hasScenes), user, [], [], undefined, options)
  // A request that could not be sent when the video was made has now gone:
  await clearStartError(projectId).catch(() => undefined)
  return chat
}

export async function requestStudioMake(projectId: string, user: UserRecord): Promise<Chat> {
  const brief = await requireBrief(projectId)
  if (brief.kind !== 'studio') throw new AppError('bad_kind', 'This project does not use freeform mode.', 409)
  await assertIdle(projectId)
  const chat = await planChat(projectId, user)
  await sendTurn(chat, studioRequest(brief), user)
  await clearStartError(projectId).catch(() => undefined)
  return chat
}

async function assertIdle(projectId: string): Promise<void> {
  await restoreRun(projectId)
  if (activeTurnOf(projectId) || isRunActive(projectId) || runningStages(projectId).length > 0) {
    throw new AppError('busy', BUSY, 409)
  }
}

async function planChat(projectId: string, user: UserRecord, chatId?: string): Promise<Chat> {
  const chats = await listChats(projectId)
  const named = chatId ? chats.find((chat) => chat.id === chatId) : undefined
  if (chatId && !named) throw notFound('Chat')
  const found = named ?? chats[0]
  if (found) return found
  return createChat(projectId, PLAN_CHAT_TITLE)
}

const AUTO_NEEDS_THEME = 'Switched to **auto**. Send a topic and I will plan the video.'

export async function setPlanMode(
  projectId: string,
  user: UserRecord,
  mode: PlanMode,
  chatId?: string,
): Promise<{ mode: PlanMode; chatId: string; started: boolean; stopped: boolean }> {
  const brief = await requireBrief(projectId)
  const chat = await planChat(projectId, user, chatId)
  if (mode === 'ask') {
    const stopped = await stopAuto(chat)
    let started = false
    const style = briefStyleOf(brief)
    const undecided = style !== undefined && !briefStyleDone(style)
    if (stopped && (BRIEF_ASKS.some((key) => !(brief[key] ?? '').trim()) || undecided) && !activeTurnOf(projectId)) {
      await sendTurn(chat, ASK_NEXT_REQUEST, user, [], [], undefined, { quiet: true })
      started = true
    }
    return { mode, chatId: chat.id, started, stopped }
  }
  if (activeTurnOf(projectId) || isRunActive(projectId) || runningStages(projectId).length > 0) {
    return { mode, chatId: chat.id, started: false, stopped: false }
  }
  if (!brief.theme.trim()) {
    await appendEvent(projectId, chat.id, { type: 'assistant', id: newEventId(), at: nowIso(), text: AUTO_NEEDS_THEME, final: true })
    return { mode, chatId: chat.id, started: false, stopped: false }
  }
  await assertIdle(projectId)
  await sendTurn(chat, autoStartRequest(brief), user, [], [], undefined, { auto: true, quiet: true })
  await clearStartError(projectId).catch(() => undefined)
  return { mode, chatId: chat.id, started: true, stopped: false }
}
