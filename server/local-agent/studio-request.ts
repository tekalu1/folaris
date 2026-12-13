import type { BriefBody } from '../../shared/types'

const STUDIO_MARK = 'Freeform video assembly'

export function studioRequest(brief: Pick<BriefBody, 'theme' | 'targetSec'>): string {
  const head = `Video (${brief.targetSec} seconds) — ${STUDIO_MARK}: use references and script to divide scenes, add direction notes, narration, music and necessary text or 2D tracks. Stop at text placeholders without generating images.`
  const theme = brief.theme.trim()
  return theme ? `${head}\n\nTopic:\n${theme}` : head
}

/** Whether a message is the request above (the scripted agent answers it; the turn end knows where to stop). */
export function isStudioRequest(text: string): boolean {
  return text.includes(STUDIO_MARK)
}
