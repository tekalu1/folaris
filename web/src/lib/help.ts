import type { Step } from './steps'

export const HELP_CHAPTERS = ['list', 'plan', 'make', 'export', 'faq'] as const

export type HelpAnchor = (typeof HELP_CHAPTERS)[number]

export const isHelpAnchor = (id: string): id is HelpAnchor => (HELP_CHAPTERS as readonly string[]).includes(id)

export const helpPath = (anchor?: HelpAnchor): string => (anchor ? `/help#${anchor}` : '/help')

const OF_STEP: Record<Step, HelpAnchor> = { plan: 'plan', make: 'make', video: 'export' }

export const helpAnchorOfStep = (step: Step): HelpAnchor => OF_STEP[step]
