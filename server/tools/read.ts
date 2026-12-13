import { waitForReferences } from './refs-auto'
import { currentUses, matchingUses } from '../../shared/reference-use'
import { scriptGuide } from '../reference-use'
import { referenceSite } from '../../shared/references'
import { projectStatus, readArtifact, readArtifacts } from '../artifacts/index'
import { scenesToRemake } from '../artifacts/remake'
import { type ToolCtx, runTool } from './context'


export type ReadWhat = 'brief' | 'research' | 'script' | 'beats' | 'status'

const MAX_TEXT = 200

function short(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text
}

export async function readProject(
  ctx: ToolCtx,
  input: { what: ReadWhat },
): Promise<Record<string, unknown>> {
  const what = input.what
  if (what === 'brief') await waitForReferences(ctx)
  return runTool(ctx, 'read', input, 'Reading content…', async () => {
    const result = await gather(ctx.projectId, what)
    return { result, label: 'Content loaded', detail: result.summary as string | undefined }
  })
}

async function gather(projectId: string, what: ReadWhat): Promise<Record<string, unknown>> {
  if (what === 'status') {
    const status = await projectStatus(projectId)
    return {
      ok: true,
      what,
      summary: `${status.doneCount}/${status.total}`,
      current: status.current,
      // again, and why — the same list the screen shows before it does.
      stages: status.stages.map((s) => ({
        kind: s.kind,
        state: s.state,
        summary: s.summary,
        ...(s.reason ? { reason: s.reason } : {}),
        ...(s.remake ? { remake: s.remake } : {}),
      })),
    }
  }

  if (what === 'brief') {
    const brief = await readArtifact(projectId, 'brief')
    if (!brief) return { ok: true, what, missing: true }
    // A brief saved before every video researched may still say `research: false`. It is not rewritten, but
    const { research: _research, ...body } = brief.body as typeof brief.body & { research?: boolean }
    const references = body.references?.map(ref => {
      const { analysis, corrections: _edits, url, preview, ...rest } = ref
      const { url: _source, scenes: _scenes, ...progress } = analysis ?? {}
      return {
        ...rest,
        ...(url && referenceSite(url) === 'youtube' ? {} : { url, preview }),
        ...(analysis && { analysis: progress, guide: scriptGuide(ref) }),
      }
    })
    if (body.droppedRefs) body.droppedRefs = body.droppedRefs.filter(url => referenceSite(url) !== 'youtube')
    return { ok: true, what, summary: `${brief.body.targetSec} seconds`, brief: { ...body, references } }
  }

  if (what === 'research') {
    const research = await readArtifact(projectId, 'research')
    if (!research) return { ok: true, what, missing: true }
    const { sources, facts, plan } = research.body
    return {
      ok: true,
      what,
      summary: `Sources: ${sources.length} · Facts: ${facts.length}`,
      ...(plan ? { plan } : {}),
      facts: facts.map((f) => ({
        id: f.id,
        text: short(f.text),
        sourceIds: f.sourceIds,
        ...(f.unverified ? { unverified: true, ...(f.unverifiedReason ? { unverifiedReason: short(f.unverifiedReason) } : {}) } : {}),
      })),
      sources: sources.map((s) => ({ id: s.id, title: short(s.title), domain: s.domain, url: s.url })),
    }
  }

  if (what === 'script') {
    const script = await readArtifact(projectId, 'script')
    if (!script) return { ok: true, what, missing: true }
    const rows = (await readArtifact(projectId, 'beats'))?.body.beats ?? []
    const split = rows.length > 0
    const uses = script.body.referenceUses
    const references = uses && (await readArtifact(projectId, 'brief'))?.body.references
    return {
      ok: true,
      what,
      summary: `${script.body.sentences.length} sentences`,
      ...(uses && { referenceUses: currentUses(matchingUses(references ?? [], uses), script.body.sentences, rows) }),
      // After the split the rows are the script (server/artifacts/remake.ts);
      // these sentences are only what it was first split from.
      ...(split ? { note: 'After splitting, edit the script in scene rows.' } : {}),
      sentences: script.body.sentences.map((s, i) => ({
        n: i + 1,
        id: s.id,
        text: short(s.text),
        factIds: s.factIds,
      })),
    }
  }

  const artifacts = await readArtifacts(projectId)
  const beats = artifacts.beats
  if (!beats) return { ok: true, what, missing: true }
  const { assets, audio } = artifacts
  const remake = new Map(scenesToRemake(artifacts).map((scene) => [scene.beatId, scene.why]))
  return {
    ok: true,
    what,
    summary: `${beats.body.beats.length} scenes`,
    // other tools take. Both, so the agent never has to translate.
    beats: beats.body.beats.map((beat, i) => ({
      n: i + 1,
      id: beat.id,
      sentenceId: beat.sentenceId,
      narration: short(beat.narration),
      query: short(beat.asset.query),
      image: assets?.body.items[beat.id]?.status === 'ready',
      voice: Boolean(audio?.body.items[beat.id]),
      ...(remake.has(beat.id) ? { remake: remake.get(beat.id) } : {}),
    })),
  }
}
