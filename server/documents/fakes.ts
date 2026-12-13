import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import { createCanvas } from '@napi-rs/canvas'
import { hashBody } from '../artifacts/store'
import { abortableDelay } from '../lib/activity'
import type { Parts } from './pipeline'

// Fictional meeting notes for offline previews.
const passages = [
  'The first workshop proposed cooperation between two space programs facing the same harsh environment in orbit.',
  'At the second workshop both teams negotiated compatible docking equipment for a future joint flight.',
]
const usage = { input: null, output: null, reasoning: null, cached: null }
const estimateTokens: Parts['estimateTokens'] = (docs) =>
  docs.reduce((sum, d) => sum + d.pages.reduce((n, p) => n + Math.ceil(p.text.length / 4), 0), 0)

export const fakes: Parts = {
  estimateTokens,
  async extractPdf({ attachmentId: docId, name, filePath, onProgress, signal }) {
    const digest = createHash('sha256')
    for await (const chunk of createReadStream(filePath)) digest.update(chunk)
    const pages = passages.map((text, i) => ({
      docId,
      page: i + 1,
      text,
      status: 'text' as const,
      pageHash: createHash('sha256').update(text).digest('hex'),
      spans: [{ start: 0, end: text.length, box: { x: 0.08, y: 0.25, width: 0.84, height: 0.23 } }],
    }))
    for (let i = 0; i <= pages.length; i++) {
      onProgress?.(i, pages.length)
      await abortableDelay(350, signal)
    }
    return {
      info: {
        docId,
        attachmentId: docId,
        name,
        hash: digest.digest('hex'),
        pageCount: pages.length,
        extractorVersion: 'sample-1',
      },
      pages,
    }
  },
  async readBundle({ bundle, focus, question, signal, onEvent }) {
    const startedAt = new Date().toISOString()
    onEvent?.({ type: 'sent', elapsedMs: 0 })
    await abortableDelay(3200, signal)
    const input = estimateTokens(bundle)
    const quotes = passages.map((quote, i) => ({ docId: bundle[0].info.docId, page: [37, 340][i], quote }))
    const finding = {
      id: 'docking',
      title: 'From Shared Goals to Docking Hardware',
      claim:
        'Space cooperation shifted from shared rhetoric about a hostile environment to negotiated hardware compatibility for a joint mission.',
      whyWholeBundle:
        'The earlier statement frames the goal. The later meeting describes concrete work on compatibility.',
      quotes,
    }
    return {
      record: {
        startedAt,
        elapsedMs: 3200,
        inputTokens: input,
        model: 'sample',
        promptVersion: 'sample-1',
        version: hashBody(bundle.map((d) => d.info)).slice(7),
        question: focus ?? question ?? '',
        pages: bundle.length * 2,
      },
      usage: { ...usage, input },
      hook: finding.title,
      findings: [
        finding,
        {
          ...finding,
          id: 'missing',
          title: 'Missing passage',
          claim: 'A joint launch date was set.',
          quotes: [quotes[0], { ...quotes[1], quote: 'No such passage.' }],
        },
        { ...finding, id: 'unsupported', title: 'Unsupported conclusion', claim: 'The mission was completed.' },
      ],
      rawPath: '',
    }
  },
  locateQuotes(candidates, bundle) {
    return candidates.map((candidate) => {
      const page = bundle
        .find((d) => d.info.docId === candidate.docId)
        ?.pages.find((p) => p.text === candidate.quote)
      if (!page) return { ok: false, candidate, reason: 'not_found' }
      return {
        ok: true,
        candidate,
        similarity: 1,
        moved: page.page !== candidate.page,
        citation: {
          ...candidate,
          id: 'sample-' + page.page,
          page: page.page,
          verified: true,
          start: 0,
          end: page.text.length,
          boxes: [page.spans[0].box],
          pageHash: page.pageHash,
        },
      }
    })
  },
  async checkFindings({ items, signal }) {
    await abortableDelay(1400, signal)
    return {
      usage,
      elapsedMs: 1400,
      verdicts: items.map(({ finding: { id, claim } }) =>
        id === 'unsupported'
          ? { id, claim, verdict: 'reject', reason: 'Discussion does not establish completion.' }
          : { id, claim, verdict: 'supported', reason: 'Both passages support the claim.' },
      ),
    }
  },
  renderPage: samplePages('Workshop', passages),
}

export function samplePages(title: string, lines: string[]): Parts['renderPage'] {
  return async ({ page, width, outPath, highlight }) => {
    const height = Math.ceil(width * 1.3)
    const canvas = createCanvas(width, height)
    const ctx = canvas.getContext('2d')
    ctx.scale(width / 1000, width / 1000)
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, 1000, 1300)
    ctx.fillStyle = '#ffe79a'
    for (const box of highlight ?? [])
      ctx.fillRect(box.x * 1000, box.y * 1300, box.width * 1000, box.height * 1300)
    ctx.fillStyle = '#182238'
    ctx.font = '30px serif'
    ctx.fillText(title + '  /  Sample page  ' + page, 90, 140)
    let line = '',
      y = 380
    for (const word of lines[page - 1].split(' ')) {
      if (ctx.measureText(line + word).width > 800) {
        ctx.fillText(line, 100, y)
        y += 45
        line = ''
      }
      line += word + ' '
    }
    ctx.fillText(line, 100, y)
    await fs.writeFile(outPath, canvas.toBuffer('image/png'))
    return { path: outPath, width, height }
  }
}
