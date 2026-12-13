import {
  type ArtifactKind,
  type ArtifactSet,
  type BeatSpec,
  type ProjectStatus,
  type RunInfo,
  type StageKind,
  type StageProgress,
  type StageState,
  type StageStatus,
  STAGE_KINDS,
} from '../../shared/types'
import { groupByBeatId, pictureGroups } from '../../shared/pictures'
import { mainBeats, canHaveVoice, remakeReason, scenesToRemake } from './remake'
import { briefContentMatches } from './store'
import type { VoiceTidy } from './voice-format'

/**
 * Whether each stage is done, and if not, why — as a pure function of the
 * artifacts on disk plus the list of stages a tool is working on right now.
 *
 * No model is asked and no heuristic is applied: a stage is out of date
 * exactly when a hash it recorded no longer matches the upstream it names.
 * The scenes are the exception, and the one rule for them lives in
 * `./remake.ts`: once there are scenes, the script *is* the scene rows, and
 * only the rows that changed are made again.
 *
 * There are five stages, not seven: `assets` and
 * `audio` are still artifacts, but as *work* they belong to the scenes — one
 * button makes the scenes, their pictures and their voices together.
 */

export interface StatusInput {
  artifacts: ArtifactSet
  /** Artifacts a tool is inside right now (`assets` / `audio` count as scenes). */
  running?: ArtifactKind[]
  /** The stage button run in flight, or the last one, when there is one. */
  run?: RunInfo
  /**
   * The scenes a run in flight was narrowed to (`POST /run/beats { beatIds }`).
   * Left out for a whole-stage run, where the target is worked out from the
   * artifacts instead — see `beatTargets`.
   */
  targetBeatIds?: string[]
  tidying?: VoiceTidy
}

/** 「Script changed」 — why a downstream stage went stale. */
const CHANGED: Record<ArtifactKind, string> = {
  brief: 'Brief changed',
  research: 'Research changed',
  script: 'Script changed',
  beats: 'Scenes changed',
  assets: 'Images changed',
  audio: 'Audio changed',
  render: 'Video changed',
}


export interface BeatTargetInput {
  beatIds?: string[]
  all?: boolean
}

export function assetTargets(artifacts: ArtifactSet, input: BeatTargetInput = {}): BeatSpec[] {
  const groups = pictureGroups(mainBeats(artifacts, 'visual'))
  if (input.all && !input.beatIds?.length) return groups.map((g) => g.lead)
  const named = input.beatIds && input.beatIds.length > 0
    ? input.beatIds
    : scenesToRemake(artifacts).filter((scene) => scene.picture).map((scene) => scene.beatId)
  const of = groupByBeatId(groups)
  const leads = new Set(named.map((id) => of.get(id)?.lead.id).filter(Boolean) as string[])
  return groups.filter((g) => leads.has(g.lead.id)).map((g) => g.lead)
}

export function audioTargets(artifacts: ArtifactSet, input: BeatTargetInput = {}): BeatSpec[] {
  const beats = mainBeats(artifacts, 'voice').filter(canHaveVoice)
  if (input.all && !input.beatIds?.length) return beats
  const named = new Set(input.beatIds && input.beatIds.length > 0
    ? input.beatIds
    : scenesToRemake(artifacts).filter((scene) => scene.voice).map((scene) => scene.beatId))
  return beats.filter((b) => named.has(b.id))
}

/* ------------------------------------------------------------- summaries */

function mmss(sec: number): string {
  const whole = Math.max(0, Math.round(sec))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

function summaryOf(kind: StageKind, artifacts: ArtifactSet): string {
  switch (kind) {
    case 'brief': {
      const brief = artifacts.brief?.body
      return brief ? `${brief.targetSec} s` : ''
    }
    case 'research': {
      const research = artifacts.research?.body
      const count = research?.evidence?.facts.length ?? 0
      return research ? count + (count === 1 ? ' verified finding' : ' verified findings') : ''
    }
    case 'script': {
      const script = artifacts.script?.body
      return script ? `${script.sentences.length} sentence${script.sentences.length === 1 ? '' : 's'}` : ''
    }
    case 'beats':
      return artifacts.beats ? `${artifacts.beats.body.beats.length} scene${artifacts.beats.body.beats.length === 1 ? '' : 's'}` : ''
    case 'render':
      return artifacts.render ? mmss(artifacts.render.body.durationSec) : ''
  }
}

export function stageProgress(artifacts: ArtifactSet): StageProgress {
  const pictures = pictureGroups(mainBeats(artifacts, 'visual')).length
  const voices = mainBeats(artifacts, 'voice').filter(canHaveVoice).length
  const imagesLeft = assetTargets(artifacts).length
  const audioLeft = audioTargets(artifacts).length
  return {
    images: { done: Math.max(0, pictures - imagesLeft), total: pictures },
    audio: { done: Math.max(0, voices - audioLeft), total: voices },
  }
}

function beatTargets(artifacts: ArtifactSet, explicit?: string[]): string[] {
  if (explicit && explicit.length > 0) return explicit
  return scenesToRemake(artifacts).map((scene) => scene.beatId)
}

/* ----------------------------------------------------------------- stages */

/**
 * What each stage is built on, in stage terms. This is not `UPSTREAM` in the
 * store: that map is about artifacts (and still records `assets` / `audio` as
 * inputs of the render), while this one is about the five things the rail
 * shows.
 */
const STAGE_UPSTREAM: Record<StageKind, StageKind[]> = {
  brief: [],
  research: ['brief'],
  script: ['brief', 'research'],
  // The scenes stage is decided by ./remake.ts alone, before this is read.
  beats: [],
  render: ['beats'],
}

/** Stages the video can go on without (research is only something to refer to). */
const OPTIONAL_STAGES = new Set<StageKind>(['research'])

/** The artifacts each stage owns. The scenes stage owns three. */
const STAGE_ARTIFACTS: Record<StageKind, ArtifactKind[]> = {
  brief: ['brief'],
  research: ['research'],
  script: ['script'],
  beats: ['beats', 'assets', 'audio'],
  render: ['render'],
}

/** The upstream hashes this artifact recorded that no longer match. */
function movedUpstreams(kind: ArtifactKind, artifacts: ArtifactSet, tidying?: VoiceTidy): ArtifactKind[] {
  const envelope = artifacts[kind]
  if (!envelope) return []
  const moved: ArtifactKind[] = []
  for (const [upstream, recorded] of Object.entries(envelope.inputs) as [
    ArtifactKind,
    string,
  ][]) {
    const current = artifacts[upstream]
    const swap = upstream === 'audio' || upstream === 'assets' ? tidying?.[upstream] : undefined
    const swapped = !!swap && recorded === swap.from && current?.hash === swap.to
    const same = swapped || (upstream === 'brief' && recorded.startsWith('brief-content:') && artifacts.brief
      ? briefContentMatches(artifacts.brief.body, recorded)
      : current?.hash === recorded)
    if (!current || !same) moved.push(upstream)
  }
  return moved
}

function stageOf(
  kind: StageKind,
  artifacts: ArtifactSet,
  running: ArtifactKind[],
  decided: Map<StageKind, StageState>,
  targetBeatIds?: string[],
  tidying?: VoiceTidy,
): StageStatus {
  const envelope = artifacts[kind]
  const base: StageStatus = {
    kind,
    state: 'missing',
    summary: summaryOf(kind, artifacts),
    version: envelope?.version,
  }

  // The scenes stage is running while *any* of its three artifacts is being
  // made: splitting, drawing and reading out loud are one press of one button.
  if (STAGE_ARTIFACTS[kind].some((k) => running.includes(k))) {
    if (kind !== 'beats') return { ...base, state: 'running' }
    const targets = beatTargets(artifacts, targetBeatIds)
    return {
      ...base,
      state: 'running',
      progress: stageProgress(artifacts),
      ...(targets.length > 0 ? { targetBeatIds: targets } : {}),
    }
  }
  if (!envelope) return base

  // Once there are scenes, the script is the scene rows (./remake.ts): an
  // edit lands on the rows, and the scenes stage is out of date exactly when
  // there is a scene to make again — never because the script, the brief or
  // the notes it was first split from have moved on.
  const scenes = (artifacts.beats?.body.beats.length ?? 0) > 0
  if (kind === 'script' && scenes) return { ...base, state: 'done' }
  if (kind === 'beats') {
    const remake = scenesToRemake(artifacts)
    return remake.length > 0
      ? { ...base, state: 'stale', reason: remakeReason(remake), remake }
      : { ...base, state: 'done' }
  }

  // The render records the pictures and the voices it drew as well as the
  // scenes, and all three still count: a video made before one picture was
  // replaced is out of date even though the scenes stage is perfectly fine.
  const moved = movedUpstreams(kind, artifacts, tidying)
  if (moved.length > 0) return { ...base, state: 'stale', reason: CHANGED[moved[0]] }

  // Staleness travels downhill. A stage whose own record still matches, but
  // which was built on something that is itself out of date, is not done: the
  // video would be made from a storyboard nobody has rebuilt yet. Without
  // script written without it (the search failed, or the video was made
  // before every video researched) is not out of date for that.
  const rotten = STAGE_UPSTREAM[kind].find((up) => {
    const state = decided.get(up)
    return state === 'stale' || (state === 'missing' && !OPTIONAL_STAGES.has(up))
  })
  if (rotten) return { ...base, state: 'stale', reason: CHANGED[rotten] }

  return { ...base, state: 'done' }
}

/**
 * The whole rail. `current` is the first stage that is not finished, which is
 * also the stage the header's main button offers to make.
 */
export function stageStatus(input: StatusInput): ProjectStatus {
  const running = [...(input.running ?? []), ...(input.run?.state === 'running' ? [input.run.stage] : [])]
  // STAGE_KINDS is in dependency order, so one pass is enough for the downhill
  // rule above: every upstream is already decided.
  const decided = new Map<StageKind, StageState>()
  const stages = STAGE_KINDS.map((kind) => {
    const stage = stageOf(kind, input.artifacts, running, decided, input.targetBeatIds, input.tidying)
    decided.set(kind, stage.state)
    return stage
  })
  // Research that was never made is not something left to do: it stays in
  // `stages` (its tab is always there) but out of the count and of `current`.
  const visible = stages.filter((s) => !(OPTIONAL_STAGES.has(s.kind) && s.state === 'missing'))
  const doneCount = visible.filter((s) => s.state === 'done').length
  const current = visible.find((s) => s.state !== 'done')?.kind ?? 'render'
  return { stages, current, doneCount, total: visible.length, run: input.run }
}
