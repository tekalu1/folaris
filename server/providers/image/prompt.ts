/**
 * The one wording every image provider asks with.
 *
 * It lives on its own so that swapping the model
 * changes the price and nothing else: the same sentence has to reach every
 * model, or a side-by-side comparison compares two different questions.
 *
 * It is a pure function of its request on purpose: the caller builds the same
 * string to write into `llm.jsonl`, so the log is the prompt that was sent and
 * not a paraphrase of it.
 */
import { type ReferenceNote, referenceNoteLines } from '../../../shared/references'
import { formatLabel } from '../../../shared/style'
import type { Format } from '../../../shared/types'

/** What one scene asks its picture to be. */
export interface ImageRequest {
  query: string
  theme?: string
  narration?: string
  look?: string
  format?: Format
  references?: ReferenceNote[]
}

export function imagePrompt(req: ImageRequest): string {
  const theme = (req.theme ?? '').trim()
  const narration = (req.narration ?? '').trim()
  const look = (req.look ?? '').trim()
  const refs = referenceNoteLines(req.references ?? [])
  return [
    `${formatLabel(req.format)}. Generate one ${look ? '' : 'photographic '}background image.`,
    '',
    ...(look ? [`Style: ${look}`] : []),
    ...(theme ? [`Video topic: ${theme}`] : []),
    ...(narration ? [`Narration: ${narration}`] : []),
    `Scene subject: ${req.query}`,
    ...(refs.length ? ['', 'References for mood, color and composition:', ...refs] : []),
    '',
    'Instructions:',
    '- Feature the scene subject prominently without unrelated props.',
    '- Place it in the upper or lower third. Fill the central caption area (40–60% height) with natural background texture.',
    '- Avoid scattering props in corners and leaving the center blank.',
    '- Avoid charts, tables, signs and documents requiring text.',
    `- No text, logos, watermarks or recognizable real faces.${look ? '' : ' Use muted tones.'}`,
  ].join('\n')
}
