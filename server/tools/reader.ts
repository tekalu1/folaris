import { readArtifact } from '../artifacts/store'
import { AppError } from '../lib/errors'
import { withLlmPurpose } from '../lib/llm-log'
import { getLlm, type ReaderAnswer } from '../providers/index'
import { type ToolResult, requireBrief } from './brief'
import { type ToolCtx, runTool } from './context'

/** How many times one turn may ask the reader, whatever the script's version. */
const READER_MAX_CALLS = 2

/** What one turn remembers about the reader: how often it asked, and what it was told of each text. */
interface ReaderTurn {
  startedAt: number
  calls: number
  answers: Map<string, ReaderAnswer>
}

const turns = new Map<string, ReaderTurn>()

function readerTurn(ctx: ToolCtx): ReaderTurn | undefined {
  if (ctx.turnStartedAt === undefined) return undefined
  const key = `${ctx.projectId}:${ctx.chatId ?? '-'}`
  const found = turns.get(key)
  if (found?.startedAt === ctx.turnStartedAt) return found
  // A long-lived server sees many chats; drop what no turn can reach any more.
  if (turns.size > 500) for (const [k, v] of turns) if (v.startedAt < ctx.turnStartedAt - 86_400_000) turns.delete(k)
  const next: ReaderTurn = { startedAt: ctx.turnStartedAt, calls: 0, answers: new Map() }
  turns.set(key, next)
  return next
}

/** Whether the reader named anything worth changing. `unclear` alone is not a reason to rewrite. */
export function hasReaderFixes(answer: Pick<ReaderAnswer, 'fixes'>): boolean {
  return answer.fixes.length > 0
}

/** The reader's answer as the chat card's lines: what to fix first, then what is only a remark. */
function readerNotes(answer: ReaderAnswer, max = 10): string[] {
  const notes = [
    ...answer.fixes.map((fix) => `Fix scene ${fix.sentence}：${fix.what}${fix.why ? ` (${fix.why})` : ''}`),
    ...answer.unclear.map((line) => `Reference: ${line}`),
  ]
  return notes.length > max ? [...notes.slice(0, max), `More: ${notes.length - max} total`] : notes
}

export async function askReader(ctx: ToolCtx): Promise<ToolResult> {
  return runTool(ctx, 'ask_reader', {}, 'Getting first impressions', async (progress) => {
    const brief = await requireBrief(ctx.projectId)
    const script = await readArtifact(ctx.projectId, 'script')
    if (!script || script.body.sentences.length === 0) {
      throw new AppError('empty_script', 'Create a script first.')
    }
    // Once split, the scene rows are the script (server/artifacts/remake.ts).
    const beats = (await readArtifact(ctx.projectId, 'beats'))?.body.beats ?? []
    const lines =
      beats.length > 0
        ? beats.filter((b) => b.kind === 'main' && b.narration.trim()).map((b) => b.narration)
        : script.body.sentences.map((s) => s.text)
    const turn = readerTurn(ctx)
    // Every call counts, a repeated version too: two is what one request gets.
    if (turn) {
      if (turn.calls >= READER_MAX_CALLS) {
        throw new AppError('reader_limit', 'Limit of two reviews per request.')
      }
      turn.calls += 1
    }
    const logged = { kind: 'script' as const, from: script.version, to: script.version }
    // The same narration gets the same answer: asking again cannot tell anything new.
    const read = lines.join('\n')
    const already = turn?.answers.get(read)
    if (already) {
      return {
        result: { ok: true, kind: 'script', version: script.version, summary: already.topic, reader: already, theme: brief.theme, cached: true } as ToolResult,
        label: 'Returning previous review of this draft',
        detail: already.topic,
        notes: readerNotes(already),
        logged: { ...logged, summary: already.topic },
      }
    }
    const llm = getLlm('script')
    progress.state({ phase: 'waiting', label: 'Waiting for feedback' })
    let answer: ReaderAnswer
    try {
      answer = await withLlmPurpose('ask_reader', () => llm.askReader(read, ctx.signal))
    } catch (err) {
      // A failed call read nothing; it must not use up the turn's two.
      if (turn) turn.calls -= 1
      throw err
    }
    turn?.answers.set(read, answer)
    return {
      result: {
        ok: true,
        kind: 'script',
        version: script.version,
        summary: answer.topic,
        reader: answer,
        // For comparison only: the reader never saw it.
        theme: brief.theme,
      } as ToolResult,
      label: hasReaderFixes(answer) ? 'Review complete. Changes suggested.' : 'Review complete. No changes suggested.',
      detail: answer.topic,
      notes: readerNotes(answer),
      logged: { ...logged, summary: answer.topic },
    }
  })
}
