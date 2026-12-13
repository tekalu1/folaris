export const QUESTION_LIMIT = 240
export const TOKEN_LIMIT = 4_000_000

/**
 * Contracts between the parts of the document pipeline. Each part is built in parallel by a different
 * worker, so the function shapes are fixed here. Implement them exactly; change this file only through
 * the integrator.
 *
 * Flow: extractPdf (per PDF) -> estimateTokens -> readBundle (ONE request with every page) ->
 * locateQuotes (search the whole bundle; Savant's page numbers are not trusted) -> checkFindings
 * (short request) -> DocumentEvidence -> script.
 */
import type { Citation, DocumentInfo, DocumentPage, PageBox, QuoteCandidate, ReadingRecord } from './types'

export interface ExtractedDocument { info: DocumentInfo; pages: DocumentPage[] }

/** `server/documents/extract.ts`. One entry per physical PDF page, in order, starting at 1. */
export type ExtractPdf = (input: {
  attachmentId: string
  name: string
  filePath: string
  onProgress?: (done: number, total: number) => void
  signal?: AbortSignal
}) => Promise<ExtractedDocument>

/**
 * `server/documents/verify.ts`. Results keep the order of `candidates`. A quote is searched in the
 * whole bundle: exact (after whitespace / quote-mark / dash normalization) first, then fuzzy. Digits must
 * match exactly. A quote is accepted only when it resolves to exactly one place. `moved` is true when the
 * place differs from the page Savant named.
 */
export type LocateResult =
  | { ok: true; candidate: QuoteCandidate; citation: Citation; similarity: number; moved: boolean }
  | { ok: false; candidate: QuoteCandidate; reason: 'not_found' | 'ambiguous' | 'number_mismatch' | 'too_short' }
export type LocateQuotes = (candidates: QuoteCandidate[], bundle: ExtractedDocument[]) => LocateResult[]

/** `server/documents/page-image.ts`. Height follows the page's aspect ratio. Boxes are drawn as a highlight. */
export type RenderPage = (input: {
  pdfPath: string
  page: number
  width: number
  outPath: string
  highlight?: PageBox[]
}) => Promise<{ path: string; width: number; height: number }>

/** A finding as Savant proposed it, before its quotes are located. `quotes[].docId` is a real docId. */
export interface CandidateFinding {
  id: string
  title: string
  /** At most 30 words. */
  claim: string
  /** Why the finding needs far-apart parts of the bundle. */
  whyWholeBundle: string
  /** At least 2, verbatim, at most 30 words each. `page` is what Savant said and may be wrong. */
  quotes: QuoteCandidate[]
}

export interface ReadUsage { input: number | null; output: number | null; reasoning: number | null; cached: number | null }

export type ReadEvent = { type: 'sent' | 'keepalive' | 'first_token' | 'done'; elapsedMs: number }

/**
 * `server/documents/read.ts`. Sends exactly one request containing every page of every document.
 * Never splits, never retries with fewer pages. Throws `ReadError` with code `too_large` before sending
 * when the estimate cannot fit.
 */
export type ReadBundle = (input: {
  bundle: ExtractedDocument[]
  /** Directory where the raw response is saved (inside the project's data). */
  rawDir: string
  focus?: string
  question?: string
  effort?: 'low' | 'medium' | 'high'
  signal?: AbortSignal
  onEvent?: (event: ReadEvent) => void
}) => Promise<{
  record: ReadingRecord
  usage: ReadUsage
  hook: string
  findings: CandidateFinding[]
  /** Saved raw response. Never contains the bundle text. */
  rawPath: string
}>

export type ReadErrorCode = 'too_large' | 'request_failed' | 'timeout' | 'cancelled' | 'bad_output'

/** `server/documents/read.ts`. Estimate before sending; shown to the user next to the page count. */
export type EstimateTokens = (bundle: ExtractedDocument[]) => number

/** `server/documents/check.ts`. One short request. `pages` are the located pages and their neighbors. */
export interface CheckVerdict {
  id: string
  verdict: 'supported' | 'soften' | 'reject'
  /** The claim to use: unchanged when supported, rewritten when softened. */
  claim: string
  reason: string
}
export type CheckFindings = (input: {
  items: { finding: CandidateFinding; citations: Citation[]; pages: { docId: string; page: number; text: string }[] }[]
  signal?: AbortSignal
}) => Promise<{ verdicts: CheckVerdict[]; usage: ReadUsage; elapsedMs: number }>
