import type { ResearchBody, ResearchFact, ResearchSource } from '../../shared/types'
import { readArtifact, saveArtifact } from '../artifacts/store'
import { AppError } from '../lib/errors'
import { sameSource } from '../providers/research/openrouter'
import { type ToolResult, requireBrief } from './brief'
import { type ToolCtx, runTool } from './context'
import { factKey, nextFreeId } from './research-merge'


export interface SaveNotesInput {
  notes: { text: string; url?: string; title?: string; quote?: string; unverified?: string }[]
  /** What the video means to say and what it has to find out. Replaces the one before; omitted = kept. */
  plan?: string
  /** true = these notes are the whole memo; the default adds them to it. */
  replace?: boolean
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export async function saveNotes(ctx: ToolCtx, input: SaveNotesInput): Promise<ToolResult> {
  return runTool(ctx, 'save_notes', input, 'Recording research', async () => {
    await requireBrief(ctx.projectId)
    const current = await readArtifact(ctx.projectId, 'research')
    const notes = input.notes ?? []
    for (const note of notes) {
      if (!String(note.text ?? '').trim()) throw new AppError('bad_input', 'Empty fact.')
      const url = note.url?.trim()
      if (url && !/^https?:\/\//i.test(url)) throw new AppError('bad_input', 'Use HTTP or HTTPS source URLs.')
    }

    const base: ResearchBody =
      input.replace || !current ? { queries: [], sources: [], facts: [] } : current.body
    const sources: ResearchSource[] = input.replace ? [] : [...base.sources]
    const facts: ResearchFact[] = input.replace ? [] : [...base.facts]
    const sourceIds = new Set(sources.map((s) => s.id))
    const factIds = new Set(facts.map((f) => f.id))
    const fetchedAt = new Date().toISOString()
    const added: { fact: string; source?: string; duplicate?: boolean }[] = []
    const known = new Map(facts.map((f, i) => [factKey(f.text), i]))

    for (const note of notes) {
      const url = note.url?.trim()
      const title = note.title?.trim()
      const quote = note.quote?.trim()
      let sourceId: string | undefined
      if (url) {
        // One source per page, however many facts came from it.
        const at = sources.findIndex((s) => sameSource(s.url, url) || s.url === url)
        if (at >= 0) {
          const known = sources[at]
          sourceId = known.id
          // A title given now beats the domain name a source was filed under before.
          if (title && (known.title === known.domain || known.title === known.url)) sources[at] = { ...known, title }
        } else {
          sourceId = nextFreeId('src', sourceIds)
          const domain = domainOf(url)
          sources.push({ id: sourceId, url, title: title || domain || url, domain, fetchedAt, excerpt: quote ?? '' })
        }
      }
      const text = String(note.text).replace(/\s+/g, ' ').trim()
      // The same sentence is one fact: it keeps its id, and takes the new source if it has one.
      const same = known.get(factKey(text))
      if (same !== undefined) {
        const have = facts[same]
        if (sourceId && !have.sourceIds.includes(sourceId)) facts[same] = { ...have, sourceIds: [...have.sourceIds, sourceId] }
        added.push({ fact: have.id, ...(sourceId ? { source: sourceId } : {}), duplicate: true })
        continue
      }
      const id = nextFreeId('f', factIds)
      const reason = note.unverified?.trim()
      known.set(factKey(text), facts.length)
      facts.push({
        id,
        text,
        sourceIds: sourceId ? [sourceId] : [],
        ...(quote ? { quote } : {}),
        ...(reason ? { unverified: true, unverifiedReason: reason.slice(0, 500) } : {}),
      })
      added.push({ fact: id, ...(sourceId ? { source: sourceId } : {}) })
    }

    const plan = input.plan?.trim() || current?.body.plan
    const body: ResearchBody = {
      queries: base.queries,
      sources,
      facts,
      ...(base.warnings ? { warnings: base.warnings } : {}),
      ...(plan ? { plan } : {}),
    }
    const envelope = await saveArtifact(ctx.projectId, {
      kind: 'research',
      body,
      producedBy: { tool: 'save_notes', chatId: ctx.chatId },
    })

    const summary = `Sources: ${sources.length} · Facts: ${facts.length}`
    return {
      result: {
        ok: true,
        kind: 'research',
        version: envelope.version,
        summary,
        added,
        facts: facts.length,
        sources: sources.length,
        ...(plan ? { plan } : {}),
      } as ToolResult,
      label: input.replace ? 'Research updated' : 'Research saved',
      detail: notes.length > 0 ? `Facts: ${notes.length} total` : 'Plan updated',
      refs: [{ kind: 'research' as const, version: envelope.version }],
      ...(sources.length ? { decided: [{ item: 'research' as const, count: sources.length }] } : {}),
      logged: { kind: 'research' as const, from: current?.version, to: envelope.version, summary },
    }
  })
}
