import type { DocumentsView } from '@shared/types'

import { TOKEN_LIMIT } from '@shared/docs-contract'
export { TOKEN_LIMIT }

const NEAR_SHARE = 0.8

export type UsageLevel = 'ok' | 'near' | 'full'

export function usageLevelOf(tokens: number): UsageLevel {
  if (tokens > TOKEN_LIMIT) return 'full'
  return tokens >= TOKEN_LIMIT * NEAR_SHARE ? 'near' : 'ok'
}

export function compactNumber(n: number, lang: string): string {
  return new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}

export function fullNumber(n: number, lang: string): string {
  return new Intl.NumberFormat(lang).format(n)
}

export function minutesSeconds(ms: number): { m: number; s: number } {
  const total = Math.max(0, Math.round(ms / 1000))
  return { m: Math.floor(total / 60), s: total % 60 }
}

export type ReadBlock = 'none' | 'uploading' | 'extracting' | 'failed' | 'over' | 'reading'

export function readBlockOf(view: DocumentsView | null, uploading: boolean): ReadBlock | null {
  if (!view) return 'none'
  const status = view.reading.status
  if (status === 'reading' || status === 'verifying') return 'reading'
  if (view.documents.length === 0) return uploading ? 'uploading' : 'none'
  if (uploading) return 'uploading'
  if (view.documents.some((d) => d.status === 'extracting')) return 'extracting'
  if (view.documents.some((d) => d.status === 'failed')) return 'failed'
  if (view.estimatedTokens > TOKEN_LIMIT) return 'over'
  return null
}

export function hasVerifiedFindings(view: DocumentsView | null): boolean {
  return Boolean(view?.evidence && !view.stale && view.evidence.facts.length > 0)
}
