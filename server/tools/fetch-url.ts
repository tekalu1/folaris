import { extractText, getMeta } from 'unpdf'
import { AppError } from '../lib/errors'
import { decodeHtml, pageText, pageTitle } from '../lib/page-text'
import { sniffImageExt } from '../lib/sniff'
import { download } from '../providers/media'
import { type ToolCtx, runTool } from './context'


/** The download cap: the same as the research stage's reference pages. A PDF report fits, a video does not. */
const MAX_BYTES = 8_000_000

/**
 * How much of the text one answer carries. The answer lands in the agent's
 * context whole, next to everything else in the turn, so a long page is read in
 * pieces through `nextOffset` rather than in one answer that crowds out the rest.
 */
export const FETCH_PAGE_CHARS = 8_000

export interface FetchUrlInput {
  url: string
  /** Where to start reading, in characters of the page's text: the last answer's `nextOffset`. */
  offset?: number
}

export type FetchUrlResult =
  | {
      ok: true
      url: string
      title: string
      format: 'html' | 'pdf' | 'text'
      text: string
      offset: number
      /** Where the next piece starts; null when this piece is the end. */
      nextOffset: number | null
      totalChars: number
    }
  | { ok: false; url: string; reason: string }

type Page = { format: 'html' | 'pdf' | 'text'; title: string; text: string }

async function pdfText(bytes: Buffer): Promise<Page> {
  const data = new Uint8Array(bytes)
  // Each call is handed its own copy: pdf.js may take the buffer over. The title is optional.
  const title = await getMeta(new Uint8Array(data))
    .then((meta) => String(meta.info?.Title ?? '').trim())
    .catch(() => '')
  const { text } = await extractText(data, { mergePages: true })
  return { format: 'pdf', title, text: text.replace(/[ \t　]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() }
}

/** How much of the start of a file is looked at to tell what it is: enough for a doctype and a head. */
const SNIFF_BYTES = 4096

/** HTML, or text that is meant to be read as it is. Anything else is not a page. */
function looksLikeText(bytes: Buffer): boolean {
  return !bytes.subarray(0, SNIFF_BYTES).includes(0)
}

async function readPage(bytes: Buffer): Promise<Page | string> {
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') {
    try {
      return await pdfText(bytes)
    } catch {
      return 'Cannot extract PDF text. Check for damage or encryption.'
    }
  }
  if (sniffImageExt(bytes)) return 'Images have no text body.'
  if (!looksLikeText(bytes)) return 'Expected HTML, PDF or text.'
  const raw = decodeHtml(bytes)
  if (/<(?:!doctype\s+html|html|head|body)\b/i.test(raw.slice(0, SNIFF_BYTES))) {
    return { format: 'html', title: pageTitle(raw) ?? '', text: pageText(raw) }
  }
  return { format: 'text', title: '', text: raw.replace(/\r\n?/g, '\n').trim() }
}

/** Why a download failed, in words the agent can pass on. The fence's own sentence is kept. */
function whyNot(err: unknown): string {
  if (err instanceof AppError) {
    if (err.code === 'bad_url') return err.userMessage
    if (err.code === 'too_large') return `File too large (limit ${MAX_BYTES / 1_000_000} MB).`
    if (err.code === 'media_redirect') return 'Too many redirects.'
    if (err.code === 'media_fetch') return 'Page missing or access denied.'
  }
  const code = (err as { code?: unknown; name?: unknown } | null)
  if (code?.code === 'ENOTFOUND' || code?.code === 'EAI_AGAIN') return 'Site not found. Check domain.'
  if (code?.name === 'TimeoutError') return 'Site timed out.'
  return 'Cannot fetch page.'
}

/** Never ends a piece between the two halves of a surrogate pair (an emoji, a rare kanji). */
function cut(text: string, end: number): number {
  if (end >= text.length) return text.length
  const code = text.charCodeAt(end - 1)
  return code >= 0xd800 && code <= 0xdbff ? end - 1 : end
}

export async function fetchUrl(ctx: ToolCtx, input: FetchUrlInput): Promise<FetchUrlResult> {
  const url = String(input.url ?? '').trim()
  return runTool<FetchUrlResult>(ctx, 'fetch_url', input, 'Reading page', async (progress) => {
    const failed = (reason: string) => ({
      result: { ok: false, url, reason } as FetchUrlResult,
      label: 'Cannot open page',
      detail: reason,
      logged: { summary: `ok:false ${reason}` },
    })

    if (!/^https?:\/\//i.test(url)) return failed('Enter a URL starting with http:// or https://.')
    let bytes: Buffer
    try {
      bytes = await download(url, MAX_BYTES, ctx.signal)
    } catch (err) {
      if (ctx.signal?.aborted) throw err
      return failed(whyNot(err))
    }

    progress.state({ phase: 'validating', label: 'Extracting text' })
    const page = await readPage(bytes)
    if (typeof page === 'string') return failed(page)
    if (!page.text) {
      return failed(
        page.format === 'pdf'
          ? 'No text found. This may be an image-only PDF.'
          : 'Empty text. This page may require JavaScript.',
      )
    }

    const totalChars = page.text.length
    const offset = Math.max(0, Math.floor(Number(input.offset) || 0))
    if (offset >= totalChars) return failed(`offset ${offset} exceeds text length (${totalChars} characters).`)
    const end = cut(page.text, offset + FETCH_PAGE_CHARS)
    const nextOffset = end < totalChars ? end : null
    const title = page.title || new URL(url).hostname
    return {
      result: { ok: true as const, url, title, format: page.format, text: page.text.slice(offset, end), offset, nextOffset, totalChars },
      label: 'Page read',
      detail: nextOffset === null ? title : `${title} (${end}/${totalChars} characters)`,
      logged: { summary: `${page.format} ${offset}-${end}/${totalChars}` },
    }
  })
}
