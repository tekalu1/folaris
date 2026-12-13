import type { BriefBody } from '../../shared/types'

const PLAN_MARK = 'Plan and script'

export function planRequest(brief: Pick<BriefBody, 'theme' | 'targetSec'>, hasScenes: boolean): string {
  if (!hasScenes && !brief.theme.trim()) return `Video (${brief.targetSec} seconds). Start planning by asking for a topic.`
  const head = hasScenes
    ? `Video (${brief.targetSec} seconds) — ${PLAN_MARK}: revise the scene rows and regenerate only changed scenes.`
    : `Video (${brief.targetSec} seconds) — ${PLAN_MARK}: prepare this only. Do not create scenes, images or narration yet.`
  const theme = brief.theme.trim()
  return theme ? `${head}\n\nTopic:\n${theme}` : head
}

/** Whether a message is the request above (the scripted agent answers it; nothing else needs to know). */
export function isPlanRequest(text: string): boolean {
  return text.includes(PLAN_MARK)
}

const AUTO_MARK = '[auto]'

export function autoPrompt(said: string): string {
  const head = `${AUTO_MARK} Auto mode. Decide without asking. Complete the brief, finalize collection with refs.plan, research and write the script. Stop before producing scenes, images, audio or exports.`
  return said.trim() ? `${head}\n\n${said}` : head
}

export function isAutoRequest(text: string): boolean {
  return text.startsWith(AUTO_MARK)
}

export const AUTO_STOPPED_NOTE = '(Auto stopped. Proceed step by step. Previous decisions are saved.)'

export const ASK_NEXT_REQUEST = '(Auto stopped.) Ask about just one missing brief field or undecided short video style.'

export function autoStartRequest(brief: Pick<BriefBody, 'theme' | 'targetSec'>): string {
  return `Video (${brief.targetSec} seconds). Continue.\n\nTopic:\n${brief.theme.trim()}`
}
