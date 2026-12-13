import { publish } from '../ops/documents'
import { TOKEN_LIMIT } from '../../shared/docs-contract'
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  CandidateFinding,
  CheckFindings,
  EstimateTokens,
  ExtractPdf,
  ExtractedDocument,
  LocateQuotes,
  ReadBundle,
  RenderPage,
} from '../../shared/docs-contract'
import type {
  Citation,
  DocumentEntry,
  DocumentEvidence,
  DocumentsView,
  DroppedFinding,
  ReadingRecord,
  ReadingState,
} from '../../shared/types'
import { hashBody, readArtifact } from '../artifacts/store'
import { readAttachment } from '../attachments/store'
import { AppError } from '../lib/errors'
import { recordGroup } from '../history/record'
import { projectFile } from '../lib/paths'
import { abortRun, beginRun, endRun, restoreRun, updateTask } from '../runs/registry'
import {
  documentDir,
  importPdf,
  loadBundle,
  loadView,
  pdfPath,
  previousReading,
  rememberReading,
  saveDocument,
  saveView,
} from './store'

export interface Parts {
  extractPdf: ExtractPdf
  estimateTokens: EstimateTokens
  readBundle: ReadBundle
  locateQuotes: LocateQuotes
  checkFindings: CheckFindings
  renderPage: RenderPage
}

type Failure = Extract<ReadingState, { status: 'failed' }>['code']
function failure(err: unknown): Failure {
  const codes: Failure[] = [
    'too_large',
    'timeout',
    'bad_output',
    'cancelled',
    'unreadable',
    'quote_mismatch',
    'stale',
  ]
  return codes.find((code) => code === (err as { code?: string })?.code) ?? 'request_failed'
}

function version(view: DocumentsView) {
  return hashBody(view.documents.map((d) => d.info ?? d.docId)).slice(7)
}

function summarize(view: DocumentsView) {
  const docs = view.documents
  view.pages = docs.reduce((n, d) => n + d.total, 0)
  view.estimatedTokens = docs.reduce((n, d) => n + (d.estimatedTokens ?? 0), 0)
  const digest = version(view)
  if (docs.some((d) => d.status === 'extracting')) {
    view.reading = { status: 'extracting', version: digest }
  } else if (docs.some((d) => d.status === 'failed')) {
    view.reading = { status: 'failed', code: 'unreadable', requests: 0, ...record(view, '') }
  } else {
    view.reading = { status: docs.length ? 'ready' : 'idle', version: digest }
  }
}

function record(view: DocumentsView, question: string): ReadingRecord {
  return {
    version: version(view),
    question,
    model: view.mode === 'fake' ? 'sample' : 'subq-savant-1.4',
    promptVersion: '',
    startedAt: new Date().toISOString(),
    elapsedMs: 0,
    inputTokens: null,
    estimatedTokens: view.estimatedTokens,
    pages: view.pages,
  }
}

async function verify(
  parts: Parts,
  bundle: ExtractedDocument[],
  candidates: CandidateFinding[],
  signal: AbortSignal,
  dropped: DroppedFinding[],
  timings: NonNullable<ReadingRecord['timings']>,
) {
  const items: Parameters<CheckFindings>[0]['items'] = []
  const started = Date.now()
  const results = parts.locateQuotes(
    candidates.flatMap((f) => f.quotes),
    bundle,
  )
  const byId = new Map(bundle.map((d) => [d.info.docId, d.pages]))
  let offset = 0
  for (const finding of candidates) {
    const { id, title, claim } = finding
    const matches = results.slice(offset, offset + finding.quotes.length)
    offset += finding.quotes.length
    const unique = new Map<string, Citation>()
    for (const hit of matches) {
      if (!hit.ok) continue
      const c = hit.citation
      const page = byId.get(c.docId)?.[c.page - 1]
      if (c.verified && page && page.pageHash === c.pageHash && c.boxes.length)
        unique.set(JSON.stringify([c.docId, c.page, c.start, c.end]), c)
    }
    const citations = [...unique.values()]
    if (citations.length < 2) {
      const reasons = matches.flatMap((m) => (m.ok ? [] : [m.reason.replaceAll('_', ' ')]))
      dropped.push({
        id,
        title,
        claim,
        reason: 'quote_mismatch',
        detail: reasons.join(', ') || 'Fewer than two distinct quotes.',
      })
      continue
    }
    const pages = new Set<ExtractedDocument['pages'][number]>()
    for (const c of citations) {
      const source = byId.get(c.docId)!
      for (const page of source.slice(Math.max(0, c.page - 2), c.page + 1)) pages.add(page)
    }
    const quotes = citations.map(({ docId, page, quote }) => ({ docId, page, quote }))
    items.push({
      finding: { ...finding, quotes },
      citations,
      pages: [...pages].map(({ docId, page, text }) => ({ docId, page, text })),
    })
  }
  timings.locateMs = Date.now() - started
  const facts: DocumentEvidence['facts'] = []
  const sources = new Map<string, Citation>()
  if (items.length) {
    signal.throwIfAborted()
    const { verdicts, elapsedMs } = await parts.checkFindings({ items, signal })
    timings.checkMs = elapsedMs
    for (const {
      finding: { id, title, claim, whyWholeBundle },
      citations,
    } of items) {
      const verdict = verdicts.find((v) => v.id === id)
      if (verdicts.filter((v) => v.id === id).length > 1) throw new AppError('bad_output', 'Conflicting verdicts.')
      if (!verdict || (verdict.verdict !== 'soften' && verdict.verdict !== 'supported')) {
        dropped.push({ id, title, claim, reason: 'reject', detail: verdict?.reason || 'Missing verdict.' })
        continue
      }
      const text = verdict.verdict === 'soften' ? verdict.claim : claim
      if (!text.trim()) throw new AppError('bad_output', 'Missing claim.')
      for (const citation of citations) {
        const previous = sources.get(citation.id)
        if (previous && hashBody(previous) !== hashBody(citation))
          throw new AppError('bad_output', 'Conflicting citations.')
        sources.set(citation.id, citation)
      }
      facts.push({
        id,
        text,
        whyInteresting: title,
        reasoning: whyWholeBundle,
        unverified: false,
        exceptions: [],
        sourceIds: citations.map((c) => c.id) as [string, string, ...string[]],
        premises: citations.map((c) => ({ sourceId: c.id, supports: c.quote })),
      })
    }
  }
  return { facts, sources: [...sources.values()] }
}

export function createPipeline(parts: Parts, mode: DocumentsView['mode'] = 'real') {
  // Only serialize manifest changes. Network, extraction and checking run outside the queue.
  const pending = new Map<string, Promise<unknown>>()
  const progress = new Map<string, Pick<DocumentEntry, 'done' | 'total'>>()
  const active = new Set<string>()
  function locked<T>(id: string, fn: (view: DocumentsView) => Promise<T>): Promise<T> {
    const work = async () => {
      const view: DocumentsView = (await loadView(id)) ?? {
        mode,
        documents: [],
        reading: { status: 'idle', version: '' },
        pages: 0,
        estimatedTokens: 0,
        dropped: [],
        stale: false,
      }
      const state = view.reading
      if (!view.documents.length) view.mode = mode
      if (!active.has(id) && (state.status === 'reading' || state.status === 'verifying')) {
        await restoreRun(id)
        view.reading = { ...state, status: 'failed', code: 'request_failed' }
        await saveView(id, view)
      }
      if (state.status === 'extracting') {
        let interrupted = false
        for (const d of view.documents) {
          if (d.status !== 'extracting') continue
          const current = progress.get(id + d.docId)
          if (current) Object.assign(d, current)
          else {
            d.status = 'failed'
            d.error = 'Extraction was interrupted. Remove this PDF and add it again.'
            interrupted = true
          }
        }
        summarize(view)
        if (interrupted) await saveView(id, view)
      }
      return fn(view)
    }
    const next = (pending.get(id) ?? Promise.resolve()).then(work, work)
    pending.set(id, next)
    return next.finally(() => {
      if (pending.get(id) === next) pending.delete(id)
    })
  }

  function status(id: string) {
    return locked(id, async (view) => {
      const r = view.reading
      if (r.status === 'reading' || r.status === 'verifying') r.elapsedMs = Date.now() - Date.parse(r.startedAt)
      return view
    })
  }

  async function changed(id: string, view: DocumentsView) {
    if (view.evidence || (await readArtifact(id, 'research'))?.body.evidence) {
      await publish(id)
      view.stale = true
    }
    delete view.evidence
    view.dropped = []
    summarize(view)
    await saveView(id, view)
    return view
  }

  async function extract(id: string, entry: DocumentEntry) {
    const { docId, name, attachmentId } = entry
    const key = id + docId
    const result: DocumentEntry = { ...entry, status: 'failed' }
    try {
      const doc = await parts.extractPdf({
        attachmentId,
        name,
        filePath: pdfPath(id, docId),
        onProgress: (done, total) => progress.set(key, { done, total }),
      })
      const total = doc.pages.length
      if (
        !total ||
        total !== doc.info.pageCount ||
        !doc.pages.some((p) => p.text.trim()) ||
        doc.pages.some((p, i) => p.page !== i + 1 || p.status === 'failed' || p.status === 'scan')
      ) {
        throw new AppError('unreadable', 'Some pages could not be read.')
      }
      doc.info = { ...doc.info, docId, attachmentId }
      for (const page of doc.pages) page.docId = docId
      const estimatedTokens = parts.estimateTokens([doc])
      await saveDocument(id, doc)
      Object.assign(result, { status: 'ready', info: doc.info, estimatedTokens, done: total, total })
    } catch (err) {
      result.error = err instanceof AppError ? err.userMessage : 'Could not extract text. Check for damaged or image-only pages.'
    }
    await locked(id, async (view) => {
      const current = view.documents.find((d) => d.docId === docId)
      if (!current) return
      Object.assign(current, result)
      summarize(view)
      await saveView(id, view)
    }).finally(() => progress.delete(key))
  }

  function editable(id: string) {
    if (active.has(id)) throw new AppError('busy', 'Cancel reading before editing documents.', 409)
  }

  function add(id: string, attachmentId: string) {
    return locked(id, async (view) => {
      editable(id)
      if (view.mode !== mode)
        throw new AppError('stale', 'Remove the old documents before importing in another mode.', 409)
      if (view.documents.some((d) => d.attachmentId === attachmentId)) return view
      const meta = await readAttachment(id, attachmentId)
      if (!meta) throw new AppError('missing_pdf', 'Upload a PDF first.', 404)
      await importPdf(id, attachmentId)
      const entry: DocumentEntry = {
        attachmentId,
        docId: attachmentId,
        name: meta.name,
        status: 'extracting',
        done: 0,
        total: 0,
      }
      view.documents.push(entry)
      await changed(id, view)
      progress.set(id + attachmentId, { done: 0, total: 0 })
      void extract(id, entry).catch(() => console.error('Could not save extraction status.'))
      return view
    })
  }

  function remove(id: string, docId: string) {
    return locked(id, async (view) => {
      editable(id)
      const doc = view.documents.find((d) => d.docId === docId)
      if (!doc) return view
      if (doc.status === 'extracting') throw new AppError('busy', 'Wait for extraction to finish.', 409)
      view.documents = view.documents.filter((d) => d !== doc)
      await changed(id, view)
      await fs.rm(documentDir(id, docId), { recursive: true, force: true })
      return view
    })
  }

  async function run(
    id: string,
    view: DocumentsView,
    initial: ReadingRecord,
    runId: string,
    signal: AbortSignal,
    key: string,
  ) {
    let sent = false
    let current = initial
    const dropped: DroppedFinding[] = []
    const elapsed = () => Date.now() - Date.parse(initial.startedAt)
    function announce(label: string, phase: 'waiting' | 'validating' | 'done' | 'error') {
      updateTask(id, runId, {
        id: 'reading',
        tool: 'documents.read',
        label,
        phase,
        steps: [],
        state: phase === 'done' || phase === 'error' ? phase : 'running',
        startedAt: initial.startedAt,
        updatedAt: new Date().toISOString(),
      })
    }
    try {
      announce('Reading all pages', 'waiting')
      const bundle = await loadBundle(id, view, signal)
      const estimatedTokens = parts.estimateTokens(bundle)
      if (estimatedTokens > TOKEN_LIMIT) throw new AppError('too_large', 'This bundle exceeds the token limit.')
      const rawDir = projectFile(id, 'documents/raw/' + runId)
      await fs.mkdir(rawDir, { recursive: true })
      await locked(id, async (state) => {
        state.estimatedTokens = estimatedTokens
        current = { ...current, estimatedTokens }
        state.reading = { ...current, status: 'reading', requests: 1 }
        await saveView(id, state)
      })
      signal.throwIfAborted()
      const result = await parts.readBundle({
        effort: 'high',
        bundle,
        rawDir,
        focus: initial.question || undefined,
        signal,
        onEvent: () => {
          sent = true
        },
      })
      sent = true
      signal.throwIfAborted()
      current = {
        ...result.record,
        question: initial.question,
        pages: initial.pages,
        startedAt: initial.startedAt,
        estimatedTokens,
        inputTokens: result.usage.input ?? result.record.inputTokens,
      }
      await locked(id, async (state) => {
        state.reading = { ...current, status: 'verifying', elapsedMs: elapsed(), requests: 1 }
        await saveView(id, state)
      })
      announce('Checking quotes and claims', 'validating')
      if (new Set(result.findings.map((f) => f.id)).size !== result.findings.length)
        throw new AppError('bad_output', 'Duplicate findings.')
      const timings = { readMs: result.record.elapsedMs, locateMs: 0, checkMs: 0 }
      const graph = await verify(parts, bundle, result.findings, signal, dropped, timings)
      current.timings = timings
      if (!graph.facts.length) throw new AppError('quote_mismatch', 'No findings passed verification.')
      await locked(id, async (state) => {
        signal.throwIfAborted()
        if (version(state) !== initial.version) throw new AppError('stale', 'Documents changed.')
        const reading: DocumentEvidence['reading'] = {
          ...current,
          status: 'verified',
          elapsedMs: elapsed(),
          requests: 1,
          successes: 1,
          reused: false,
        }
        const evidence = { documents: bundle.map((d) => d.info), reading, ...graph }
        await rememberReading(id, { key, evidence, dropped })
        signal.throwIfAborted()
        await recordGroup(
          { projectId: id, tool: 'run', runId },
          { opId: 'documents.read', summary: 'Save verified findings' },
          async () => {
            signal.throwIfAborted()
            await publish(id, evidence)
          },
        )
        await saveView(id, { ...state, evidence, reading, dropped, stale: false })
        announce('Findings verified', 'done')
        endRun(id, runId, 'done')
      })
    } catch (err) {
      const code = signal.aborted ? 'cancelled' : failure(err)
      // Keep provider payloads and local paths out of both project data and the UI.
      const detail = err instanceof Error && /^(HTTP [0-9]{3}|Billing stop|Stream ended early|response[.]failed)$/.test(err.message)
        ? err.message : undefined
      await locked(id, async (state) => {
        state.reading = { ...current, status: 'failed', elapsedMs: elapsed(), requests: sent ? 1 : 0, code, detail }
        state.dropped = dropped
        await saveView(id, state)
      })
      announce(code === 'cancelled' ? 'Reading cancelled' : 'Reading failed', 'error')
      endRun(id, runId, code === 'cancelled' ? 'cancelled' : 'error', code)
    } finally {
      active.delete(id)
    }
  }

  function start(id: string, question = '') {
    return locked(id, async (view) => {
      if (active.has(id)) return view
      if (!view.documents.length || view.documents.some((d) => d.status !== 'ready'))
        throw new AppError('unreadable', 'Add readable PDFs and wait for extraction.', 409)
      if (view.mode !== mode) throw new AppError('stale', 'Reimport documents in the current mode.', 409)
      if (view.estimatedTokens > TOKEN_LIMIT) throw new AppError('too_large', 'This bundle exceeds the token limit.')
      const initial = record(view, question.replace(/\s+/g, ' ').trim())
      // ReadBundle owns ReadingRecord.version. Match its original ordered input before calling it.
      const key = hashBody([mode, initial.version, initial.question])
      const cached = await previousReading(id)
      if (cached?.key === key) {
        view.reading = { ...cached.evidence.reading, reused: true }
        view.evidence = { ...cached.evidence, reading: view.reading }
        view.estimatedTokens = view.reading.estimatedTokens ?? view.estimatedTokens
        view.dropped = cached.dropped
        view.stale = false
        await publish(id, view.evidence)
        await saveView(id, view)
        return view
      }
      await restoreRun(id)
      const { info, signal } = beginRun(id, 'research')
      active.add(id)
      try {
        if (view.evidence) await publish(id)
        delete view.evidence
        view.dropped = []
        view.reading = { ...initial, status: 'reading', requests: 1 }
        await saveView(id, view)
      } catch (err) {
        active.delete(id)
        endRun(id, info.runId, 'error', 'Could not start reading.')
        throw err
      }
      void run(id, view, initial, info.runId, signal, key).catch(() =>
        endRun(id, info.runId, 'error', 'Could not save reading.'),
      )
      return view
    })
  }

  function cancel(id: string) {
    return locked(id, async (view) => {
      if (active.has(id)) abortRun(id)
      return view
    })
  }

  async function page(id: string, docId: string, n: number, width: number, citationId?: string) {
    const view = await status(id)
    if (view.mode !== mode) throw new AppError('stale', 'Open the project in its original mode.', 409)
    const info = view.documents.find((d) => d.docId === docId)?.info
    if (!info || !Number.isInteger(n) || n < 1 || n > info.pageCount)
      throw new AppError('missing_page', 'Page not found.', 404)
    if (!Number.isInteger(width) || width < 1 || width > 2400)
      throw new AppError('bad_width', 'Choose a width from 1 to 2400.')
    const citation = view.evidence?.sources.find((c) => c.id === citationId && c.docId === docId && c.page === n)
    if (citationId !== undefined && !citation)
      throw new AppError('missing_quote', 'Quote not found on this page.', 404)
    const outPath = path.join(documentDir(id, docId), randomUUID() + '.png')
    try {
      await parts.renderPage({ pdfPath: pdfPath(id, docId), page: n, width, outPath, highlight: citation?.boxes })
      return await fs.readFile(outPath)
    } finally {
      await fs.rm(outPath, { force: true })
    }
  }

  return { status, add, remove, start, cancel, page }
}
