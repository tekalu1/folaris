import type { ResearchBody, ResearchFact, ResearchSource } from '../../shared/types'
import { readArtifact, saveArtifact } from '../artifacts/store'
import { withRunning } from '../artifacts/running'
import { AppError } from '../lib/errors'
import { checkActivity } from '../lib/activity'
import { withLlmPurpose } from '../lib/llm-log'
import { newRowId, resolveId } from '../lib/ids'
import { getResearch } from '../providers/research/index'
import { type ToolCtx, runTool } from './context'
import { type ToolResult, requireBrief } from './brief'
import { settleAutoRefs } from './refs-auto'
import { mergeResearch } from './research-merge'

export interface ResearchInput {
  queries?: string[]
  maxSources?: number
}

export async function research(ctx: ToolCtx, input: ResearchInput): Promise<ToolResult> {
  return runTool(ctx, 'research', input, 'Checking input', async (progress) => {
    await settleAutoRefs(ctx)
    const brief = await requireBrief(ctx.projectId)
    const provider = getResearch()
    const current = await readArtifact(ctx.projectId, 'research')
    // The model and connection go into the log line whether the run ends well or not.
    progress.record({ model: provider.model, connection: provider.connection })

    const body: ResearchBody = await withRunning(ctx.projectId, ['research'], () => withLlmPurpose('research', () =>
      provider.run(
        {
          theme: brief.theme,
          audience: brief.audience, angle: brief.angle, tone: brief.tone,
          targetSec: brief.targetSec,
          queries: input.queries,
          maxSources: input.maxSources,
        },
        ctx.signal,
      ),
    ))

    checkActivity()
    progress.state({ phase: 'saving', label: 'Saving sources and facts' })
    // A new search adds to the memo: what was there stays, the same page or the same fact is kept once, and the
    // plan (what the video means to say) is untouched.
    const merged = mergeResearch(current?.body, body)
    const envelope = await saveArtifact(ctx.projectId, {
      kind: 'research',
      body: merged,
      producedBy: { tool: 'research', model: provider.model, chatId: ctx.chatId },
    })
    const unverified = merged.facts.filter((f) => f.unverified).length
    const summary = `Sources: ${merged.sources.length} · Facts: ${merged.facts.length}${unverified ? ` (unverified: ${unverified})` : ''}`
    return {
      result: {
        ok: true,
        kind: 'research',
        version: envelope.version,
        summary,
        sources: merged.sources.length,
        facts: merged.facts.length,
        // This run: what it brought, so the agent can say how much of it is unconfirmed.
        added: { facts: body.facts.length, unverified: body.facts.filter((f) => f.unverified).length },
        ...(unverified ? { unverified, unverifiedNote: 'Label any unverified statements as unverified in the script.' } : {}),
        ...(body.warnings?.length ? { warnings: body.warnings } : {}),
      } as ToolResult,
      label: 'Web research complete',
      detail: summary,
      refs: [{ kind: 'research' as const, version: envelope.version }],
      decided: [{ item: 'research' as const, count: merged.sources.length }],
      logged: {
        kind: 'research' as const,
        from: current?.version,
        to: envelope.version,
        summary,
      },
    }
  })
}

/* ------------------------------------------------------------- hand edits */

export interface SetResearchInput {
  /** The whole list, as the panel has it after the edit. Omitted = untouched. */
  facts?: { id?: string; text?: string; sourceIds?: string[]; kind?: ResearchFact['kind']; whyInteresting?: string }[]
  sources?: {
    id?: string
    url?: string
    title?: string
    domain?: string
    fetchedAt?: string
    excerpt?: string
  }[]
  plan?: string
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** `src1`, `src2`, … — the ids the research provider writes, continued. */
function nextId(prefix: string, taken: Set<string>): string {
  let n = 1
  while (taken.has(`${prefix}${n}`)) n += 1
  return `${prefix}${n}`
}

function normalizeSources(
  input: NonNullable<SetResearchInput['sources']>,
  current: ResearchSource[],
  aliases: Map<string, string>,
): ResearchSource[] {
  const known = new Map(current.map((s) => [s.id, s]))
  const taken = new Set(current.map((s) => s.id))
  const out: ResearchSource[] = []
  for (const raw of input) {
    const existing = raw.id ? known.get(raw.id) : undefined
    const url = (raw.url ?? existing?.url ?? '').trim()
    if (!url) throw new AppError('bad_input', 'Missing source URL.')
    if (!/^https?:\/\//.test(url)) {
      throw new AppError('bad_input', 'Use HTTP or HTTPS source URLs.')
    }
    const domain = (raw.domain ?? '').trim() || domainOf(url) || existing?.domain || ''
    out.push({
      id: existing?.id ?? newRowId(raw.id, taken, (t) => nextId('src', t), aliases),
      url,
      title: (raw.title ?? '').trim() || existing?.title || domain || url,
      domain,
      fetchedAt: raw.fetchedAt ?? existing?.fetchedAt ?? new Date().toISOString(),
      excerpt: (raw.excerpt ?? existing?.excerpt ?? '').trim(),
    })
  }
  return out
}

function normalizeFacts(
  input: NonNullable<SetResearchInput['facts']>,
  current: ResearchFact[],
  sources: ResearchSource[],
  sourceAliases: Map<string, string>,
): ResearchFact[] {
  const known = new Map(current.map((f) => [f.id, f]))
  const taken = new Set(current.map((f) => f.id))
  const live = new Set(sources.map((s) => s.id))
  // A fact keeps the name the panel gave it too, so a sentence saved a moment
  // later can still cite it.
  const aliases = new Map<string, string>()
  const out: ResearchFact[] = []
  for (const raw of input) {
    const existing = raw.id ? known.get(raw.id) : undefined
    const text = (raw.text ?? existing?.text ?? '').trim()
    if (!text) throw new AppError('bad_input', 'Empty fact.')
    const cited = raw.sourceIds ?? existing?.sourceIds ?? []
    // An id that still names a source means what it says; only one that names
    // nothing is looked up as a source renamed a moment ago in this same call.
    const resolved = cited.map((id) => (live.has(id) ? id : resolveId(id, sourceAliases)))
    out.push({
      id: existing?.id ?? newRowId(raw.id, taken, (t) => nextId('f', t), aliases),
      text,
      kind: raw.kind ?? existing?.kind,
      whyInteresting: raw.whyInteresting ?? existing?.whyInteresting,
      quote: existing?.quote,
      // An unconfirmed fact stays marked until someone rewrites the line.
      ...(existing?.unverified && existing.text === text
        ? { unverified: true, ...(existing.unverifiedReason ? { unverifiedReason: existing.unverifiedReason } : {}) }
        : {}),
      sourceIds: [...new Set(resolved)].filter((id) => live.has(id)),
    })
  }
  return out
}

export async function setResearch(
  ctx: ToolCtx,
  input: SetResearchInput,
  options: { tool?: string } = {},
): Promise<ToolResult> {
  const tool = options.tool ?? 'set_research'
  return runTool(ctx, tool, input, 'Saving research…', async () => {
    const current = await readArtifact(ctx.projectId, 'research')
    const body: ResearchBody = current?.body ?? { queries: [], sources: [], facts: [] }

    // How a new source's provisional id was renamed, when it had to be.
    const aliases = new Map<string, string>()
    const sources = input.sources
      ? normalizeSources(input.sources, body.sources, aliases)
      : body.sources
    // The facts are cleaned against the sources that survived, whether or not
    // the panel sent them: a deleted source must not stay cited anywhere.
    const facts = normalizeFacts(input.facts ?? body.facts, body.facts, sources, aliases)
    const plan = input.plan !== undefined ? input.plan.trim() : body.plan

    const envelope = await saveArtifact(ctx.projectId, {
      kind: 'research',
      body: { queries: body.queries, sources, facts, ...(body.warnings ? { warnings: body.warnings } : {}), ...(plan ? { plan } : {}) },
      producedBy: { tool, chatId: ctx.chatId },
      // An edit is not a new search: it still rests on the brief it was made
      // for, whatever has happened to the brief since.
      ...(current ? { rawInputs: current.inputs } : {}),
    })
    const summary = `Sources: ${sources.length} · Facts: ${facts.length}`
    return {
      result: {
        ok: true,
        kind: 'research',
        version: envelope.version,
        summary,
        sources: sources.length,
        facts: facts.length,
      } as ToolResult,
      label: 'Research replaced',
      detail: summary,
      refs: [{ kind: 'research' as const, version: envelope.version }],
      logged: {
        kind: 'research' as const,
        from: current?.version,
        to: envelope.version,
        summary,
      },
    }
  })
}
