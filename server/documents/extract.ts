import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, sep } from 'node:path'
import { getDocument, version, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { ExtractPdf } from '../../shared/docs-contract'
import type { DocumentPage } from '../../shared/types'

const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')) + sep
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

function openPdf(data: Buffer) {
  return getDocument({
    data: new Uint8Array(data), stopAtErrors: true, verbosity: 0,
    standardFontDataUrl: root + 'standard_fonts/', wasmUrl: root + 'wasm/',
    cMapUrl: root + 'cmaps/', cMapPacked: true,
  })
}

// Keep PDF.js document lifetimes separate, including upload checks and preview requests.
let pending = Promise.resolve()

export function withPdf<T>(data: Buffer, use: (doc: Awaited<ReturnType<typeof openPdf>['promise']>) => Promise<T>) {
  const result = pending.then(async () => {
    const task = openPdf(data)
    try {
      return await use(await task.promise)
    } finally {
      await task.destroy()
    }
  })
  pending = result.then(() => {}, () => {})
  return result
}

interface Word { value: string; x: number; y: number; width: number; height: number; angle: number; space: boolean }
const clamp = (n: number) => Math.max(0, Math.min(1, n))

// Work in PDF coordinates until reading order is fixed. A page rotation should
// change the highlight coordinates without reversing the words in a sentence.
function linesOf(words: Word[], middle: number) {
  const rows: Word[][] = []
  for (const word of words.sort((a, b) => b.y - a.y)) {
    const row = rows.at(-1)
    if (!row || row[0].y - word.y > Math.max(row[0].height, word.height) * .48) rows.push([word])
    else row.push(word)
  }
  const split = rows.map(row => {
    row.sort((a, b) => a.x - b.x)
    return row.findIndex((word, i) => {
      if (!i || word.x < middle) return false
      const end = row[i - 1].x + row[i - 1].width
      return end < middle && word.x - end > 2 * word.height
    })
  })
  const divided = split.filter(i => i > 0).length
  if (divided < 2 || divided < rows.length * .35) return rows
  const left: Word[][] = [], right: Word[][] = []
  rows.forEach((row, i) => {
    const cut = split[i]
    if (cut > 0) {
      left.push(row.slice(0, cut))
      right.push(row.slice(cut))
    } else (row[0].x >= middle ? right : left).push(row)
  })
  return left.concat(right)
}

async function readPage(page: PDFPageProxy) {
  const view = page.getViewport({ scale: 1 })
  const { items } = await page.getTextContent()
  const words: Word[] = []
  let space = false
  for (const item of items) {
    if (!('str' in item)) continue
    const [a, b, , , x, y] = item.transform
    const angle = Math.atan2(b, a)
    const unit = item.width / item.str.length
    for (const match of item.str.matchAll(/\S+/gu)) {
      const offset = match.index * unit
      words.push({ value: match[0], x: x + offset * Math.cos(angle), y: y + offset * Math.sin(angle),
        angle, width: unit * match[0].length, height: item.height || Math.hypot(a, b),
        space: space || match.index > 0 })
    }
    space = item.hasEOL || /\s$/u.test(item.str)
  }
  let text = ''
  const spans: DocumentPage['spans'] = []
  for (const row of linesOf(words, (page.view[0] + page.view[2]) / 2)) {
    if (text) text += '\n'
    let last: Word | undefined
    for (const word of row) {
      const { x, y, height, width, angle, value } = word
      if (last && (word.space || x - last.x - last.width > height * .14)) text += ' '
      const start = text.length
      text += value
      last = word
      const cos = Math.cos(angle), sin = Math.sin(angle)
      const point = (along: number, up: number) =>
        view.convertToViewportPoint(x + along * cos - up * sin, y + along * sin + up * cos)
      const corners = [point(0, height * .9), point(width, height * .9), point(0, -height * .2), point(width, -height * .2)]
      const xs = corners.map(p => clamp(p[0] / view.width))
      const ys = corners.map(p => clamp(p[1] / view.height))
      const l = Math.min(...xs), t = Math.min(...ys)
      spans.push({ start, end: text.length, box: { x: l, y: t, width: Math.max(...xs) - l, height: Math.max(...ys) - t } })
    }
  }
  return { text, spans }
}

export const extractPdf: ExtractPdf = async ({ attachmentId, name, filePath, onProgress, signal }) => {
  const data = await readFile(filePath, { signal })
  const hash = digest(data)
  const docId = attachmentId
  return withPdf(data, async pdf => {
    const pages: DocumentPage[] = []
    for (let page = 1; page <= pdf.numPages; page++) {
      signal?.throwIfAborted()
      const result: DocumentPage = { docId, page, status: 'failed', text: '', spans: [], pageHash: '' }
      try {
        const source = await pdf.getPage(page)
        try {
          Object.assign(result, await readPage(source))
          result.status = result.text ? 'text' : 'blank'
        } finally { source.cleanup() }
      } catch { result.status = 'failed' }
      result.pageHash = digest(result.text)
      pages.push(result)
      onProgress?.(page, pdf.numPages)
    }
    signal?.throwIfAborted()
    return { info: { docId, attachmentId, name, hash, pageCount: pdf.numPages, extractorVersion: 'pdfjs-' + version + '-1' }, pages }
  })
}
