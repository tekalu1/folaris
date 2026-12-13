import { documentTitle, untitledDocument } from '../../shared/document-title'
import { loadView } from '../documents/store'
import { musicTitle } from './music-title'
import { projectBytes } from '../lib/storage'
import type {
  ArtifactSet,
  BriefBody,
  ProjectStatus,
  ProjectSummary,
  ProjectView,
} from '../../shared/types'
import { DEFAULT_FORMAT, isFormat } from '../../shared/style'
import { notFound } from '../lib/errors'
import { tracksOf } from '../../shared/tracks'
// The bare registry, never the executor next to it: that one imports the
// tools, and the tools import this file.
import { restoreRun, runOf, runTargets } from '../runs/registry'
import { activeTurnOf } from '../chat/active'
import { composeBeats, videoDurationSec } from './compose'
import { identifyBackgrounds } from './backgrounds'
import { runningStages } from './running'
import { stageStatus } from './status'
import { listProjectIds, readArtifacts, readMeta, readStartError } from './store'
import { compactVoices, voiceTidyOf } from './voice-format'

export * from './compose'
export * from './migrate'
export * from './running'
export * from './status'
export * from './store'

/** Artifacts + the stage rail, the pair every route and tool starts from. */
async function loadProject(
  projectId: string,
): Promise<{ artifacts: ArtifactSet; status: ProjectStatus }> {
  const artifacts = await readArtifacts(projectId)
  if (!artifacts.brief) throw notFound('This video')
  void compactVoices(projectId, artifacts).catch((err) => {
    // eslint-disable-next-line no-console
    console.warn(`[voice-format] could not finish the WAV tidy-up in ${projectId}: ${String(err)}`)
  })
  await restoreRun(projectId)
  return { artifacts, status: statusOf(projectId, artifacts) }
}

export function statusOf(projectId: string, artifacts: ArtifactSet): ProjectStatus {
  const status = stageStatus({
    artifacts,
    running: runningStages(projectId),
    run: runOf(projectId),
    targetBeatIds: runTargets(projectId),
    tidying: voiceTidyOf(projectId),
  })
  const agent = activeTurnOf(projectId)
  return agent ? { ...status, agent } : status
}

export async function projectStatus(projectId: string): Promise<ProjectStatus> {
  const { status } = await loadProject(projectId)
  return status
}

async function displayTitle(id: string, title: string) {
  if (title.trim() && title !== untitledDocument) return title
  return documentTitle(title, (await loadView(id))?.documents ?? [])
}

export async function projectView(projectId: string): Promise<ProjectView> {
  const { artifacts, status } = await loadProject(projectId)
  const meta = await readMeta(projectId)
  for (const track of Object.values(artifacts.assets?.body.music ?? {})) {
    if (track.source !== 'generated') continue
    track.title = musicTitle(track)
    track.credit = track.credit.replace(/AI \u751f\u6210/, 'AI-generated')
  }
  const beats = await identifyBackgrounds(projectId, composeBeats(artifacts))
  const at = artifacts.brief?.producedBy.at ?? new Date().toISOString()
  const startError = await readStartError(projectId)
  return {
    id: projectId,
    startError,
    title: await displayTitle(projectId, artifacts.brief?.body.title ?? 'Untitled video'),
    createdAt: meta?.createdAt ?? at,
    updatedAt: meta?.updatedAt ?? at,
    artifacts,
    status,
    video: { beats, durationSec: videoDurationSec(beats, tracksOf(artifacts.assets?.body)) },
  }
}

/**
 * The list screen: this user's videos, newest first, one line each.
 *
 * A video with no owner on record is on nobody's list, administrators
 * included: "unowned means everyone's" would put one failed migration in front
 * of every customer.
 */
export async function listProjects(ownerId: string): Promise<ProjectSummary[]> {
  const out: ProjectSummary[] = []
  for (const id of await listProjectIds()) {
    const meta = await readMeta(id)
    if (!meta?.ownerId || meta.ownerId !== ownerId) continue
    await restoreRun(id)
    const artifacts = await readArtifacts(id)
    if (!artifacts.brief) continue
    const at = artifacts.brief.producedBy.at
    out.push({
      sizeBytes: await projectBytes(id),
      ...summaryOf(id, artifacts, artifacts.brief.body),
      title: await displayTitle(id, artifacts.brief.body.title),
      createdAt: meta?.createdAt ?? at,
      updatedAt: meta?.updatedAt ?? at,
    })
  }
  out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
  return out
}

function summaryOf(
  id: string,
  artifacts: ArtifactSet,
  brief: BriefBody,
): Omit<ProjectSummary, 'title' | 'sizeBytes' | 'createdAt' | 'updatedAt'> {
  const status = statusOf(id, artifacts)
  const beats = composeBeats(artifacts)
  const durationSec = videoDurationSec(beats, tracksOf(artifacts.assets?.body))
  const thumb = beats.find((b) => b.asset.status === 'ready' && b.asset.mediaType !== 'video' && b.asset.file)?.asset.file
  return {
    id,
    stage: status.current,
    stageState: status.stages.find((s) => s.kind === status.current)?.state ?? 'missing',
    doneCount: status.doneCount,
    total: status.total,
    kind: brief.kind ?? 'short',
    format: isFormat(brief.format) ? brief.format : DEFAULT_FORMAT,
    ...(durationSec > 0 ? { durationSec } : {}),
    ...(thumb ? { thumb } : {}),
  }
}
