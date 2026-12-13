import { BRIEF_STYLE_CHOSEN, BRIEF_STYLE_PICKS, type BriefBody, type BriefStyle, type BriefStyleChosen } from './types'

export const BRIEF_STYLE_MAX_TEXT = 40

const NAME: Record<BriefStyleChosen, string> = { explain: 'Explainer', story: 'Story', roundup: 'Summary' }

const isPick = (v: unknown): v is BriefStyle['pick'] => typeof v === 'string' && (BRIEF_STYLE_PICKS as readonly string[]).includes(v)
const isChosen = (v: unknown): v is BriefStyleChosen => typeof v === 'string' && (BRIEF_STYLE_CHOSEN as readonly string[]).includes(v)

export function briefStyleOf(brief: Pick<BriefBody, 'kind' | 'style'>): BriefStyle | undefined {
  if (brief.kind === 'studio') return undefined
  return brief.style ?? { pick: 'explain' }
}

export function briefStyleDone(style?: BriefStyle): boolean {
  if (!style) return true
  if (style.pick === 'auto') return style.chosen !== undefined
  if (style.pick === 'custom') return Boolean(style.text?.trim())
  return true
}

export function briefStyleName(style?: BriefStyle): string {
  if (!style) return ''
  if (style.pick === 'auto') return style.chosen ? `Automatic (${NAME[style.chosen]})` : 'Automatic (undecided)'
  if (style.pick === 'custom') return style.text?.trim() ? `Custom (“${style.text.trim()}”)` : 'Custom (empty)'
  return NAME[style.pick]
}

export function briefStyleLine(brief: Pick<BriefBody, 'kind' | 'style'>): string {
  const style = briefStyleOf(brief)
  return style ? briefStyleName(style) : 'Freeform has no preset style'
}

export function cleanBriefStyle(input: BriefStyle | undefined): BriefStyle | undefined {
  if (!input || !isPick(input.pick)) return undefined
  if (input.pick === 'auto') return isChosen(input.chosen) ? { pick: 'auto', chosen: input.chosen } : { pick: 'auto' }
  if (input.pick === 'custom') {
    const text = (input.text ?? '').trim().slice(0, BRIEF_STYLE_MAX_TEXT)
    return text ? { pick: 'custom', text } : undefined
  }
  return { pick: input.pick }
}
