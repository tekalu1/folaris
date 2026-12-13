
import type { ProjectView } from '@shared/types'
import { SCRIPT } from '@shared/style'

export * from '@shared/types'


/**
 * The names the screens grew up with. They are aliases, not copies: none of
 * them says anything the shared name does not.
 */
export type {
  ResearchSource as Source,
  ResearchFact as Fact,
  ResearchBody as Research,
  ArtifactSet as Artifacts,
  ChatStreamEvent as StreamEvent,
} from '@shared/types'


export { STAGE_KINDS as STAGE_ORDER } from '@shared/types'

/**
 * What the studio screen holds. POST /api/projects answers with the view and
 * the chat it started side by side; the screen only wants the chat's id, so it
 * rides on the view rather than being carried around as a second value.
 */
export type StudioProject = ProjectView & { chatId?: string }

/**
 * The frame and the caption palette belong to the composition, not to the
 * panel: the preview is only honest while it draws with the numbers the
 * renderer uses, so they are read from shared/style.ts rather than restated.
 */
export { FPS } from '@shared/style'

export const LENGTH_CHOICES = SCRIPT.lengthChoices
