import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  AssetItem,
  AudioBody,
  Beat,
  BeatSpec,
  Project,
  ScriptSentence,
} from '../../shared/types'
import { savedSceneMotion } from '../../shared/scenes'
import { SCRIPT } from '../../shared/style'
import { projectFile } from '../lib/paths'
import { normalizeBeatSpec } from './compose'
import { briefContentHash, listHistory, listProjectIds, readArtifact, readHistory, readMeta, saveArtifact, setOwner, touchProject } from './store'

/**
 * v1 → v2, once, at boot.
 *
 * A v1 `project.json` is a brief, a script, the beats, the pictures, the
 * voices and the render all in one object. Taking it apart is mechanical: the
 * pieces are already there, they were merely not addressable. The artifacts
 * are written in dependency order so each one records the hash of the upstream
 * it was actually built from — a migrated project therefore lands with every
 * stage `done`, not `stale`.
 *
 * The original file is kept at `legacy/project.json`. Nothing reads it again,
 * but throwing away the only copy of someone's video was never worth it.
 */

const MIGRATED_BY = { tool: 'migrate', at: undefined } as const

/** One sentence per line, the way v1 stored a script. */
function sentencesOf(script: string): ScriptSentence[] {
  return script
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((text, i) => ({ id: `s${i + 1}`, text, factIds: [] }))
}

/**
 * Which sentence a beat came from. v1 kept no link, but the storyboard step
 * produced one beat per sentence in order, so equal counts is the common case
 * and an exact text match covers the rest.
 */
function linkSentences(beats: Beat[], sentences: ScriptSentence[]): (string | undefined)[] {
  if (beats.length === sentences.length) return sentences.map((s) => s.id)
  return beats.map((beat) => {
    const hit = sentences.find((s) => s.text === beat.narration)
    return hit?.id
  })
}

function toSpec(beat: Beat, sentenceId: string | undefined): BeatSpec {
  return normalizeBeatSpec({
    id: beat.id,
    kind: beat.kind,
    narration: beat.narration,
    caption: beat.caption,
    asset: { query: beat.asset.query },
    sentenceId,
    factIds: [],
    ...savedSceneMotion(beat as unknown as Record<string, unknown>),
    transitionOut: beat.transitionOut,
  })
}

/** Migrates one project. Returns false when there was nothing to do. */
export async function migrateProject(projectId: string): Promise<boolean> {
  const legacyFile = projectFile(projectId, 'project.json')
  if (await readArtifact(projectId, 'brief')) return false

  let project: Project
  try {
    project = JSON.parse(await fs.readFile(legacyFile, 'utf8')) as Project
  } catch {
    return false
  }

  const title = project.title || 'Untitled video'
  await saveArtifact(projectId, {
    kind: 'brief',
    body: {
      theme: project.theme?.trim() || title,
      targetSec: project.targetSec ?? SCRIPT.defaultTargetSec,
      voice: project.voice ?? { provider: 'mock', speed: 1 },
      title,
    },
    producedBy: MIGRATED_BY,
  })

  const sentences = sentencesOf(project.script ?? '')
  if (sentences.length > 0) {
    await saveArtifact(projectId, {
      kind: 'script',
      body: { sentences },
      producedBy: MIGRATED_BY,
    })
  }

  const beats = project.beats ?? []
  if (beats.length > 0) {
    const links = linkSentences(beats, sentences)
    await saveArtifact(projectId, {
      kind: 'beats',
      body: { beats: beats.map((b, i) => toSpec(b, links[i])) },
      producedBy: MIGRATED_BY,
    })

    const items: Record<string, AssetItem> = {}
    for (const beat of beats) {
      if (!beat.asset.file || beat.asset.status !== 'ready') continue
      items[beat.id] = {
        file: beat.asset.file,
        source: beat.asset.source,
        credit: beat.asset.credit,
        status: 'ready',
        queryUsed: beat.asset.query,
      }
    }
    if (Object.keys(items).length > 0) {
      await saveArtifact(projectId, { kind: 'assets', body: { items }, producedBy: MIGRATED_BY })
    }

    const audio: AudioBody['items'] = {}
    for (const beat of beats) {
      if (beat.audio?.file) audio[beat.id] = beat.audio
    }
    if (Object.keys(audio).length > 0) {
      await saveArtifact(projectId, {
        kind: 'audio',
        body: { items: audio },
        producedBy: MIGRATED_BY,
      })
    }

    if (project.render?.file && project.render.status === 'done') {
      const durationSec =
        Math.round(beats.reduce((total, b) => total + (b.durationSec ?? 0), 0) * 1000) / 1000
      await saveArtifact(projectId, {
        kind: 'render',
        body: {
          file: project.render.file,
          durationSec,
          renderedAt: project.render.renderedAt ?? project.updatedAt ?? new Date().toISOString(),
        },
        producedBy: MIGRATED_BY,
      })
    }
  }

  const parked = projectFile(projectId, path.join('legacy', 'project.json'))
  await fs.mkdir(path.dirname(parked), { recursive: true })
  await fs.rename(legacyFile, parked)
  await touchProject(projectId)
  return true
}

export interface MigrateOptions {
  /**
   * Who inherits the videos that have no owner: they were made when the app
   * had one user and no sign-in. Absent means there is nobody to give them to
   * yet, and they stay invisible until there is.
   */
  ownerId?: string | null
  /**
   * Owners that stand for "nobody in particular" and are handed over as well —
   * the local administrator's videos, once the app is started with sign-in on.
   */
  adoptFrom?: string[]
}

/** Every project in the data directory, at boot: v1 taken apart, and an owner for each. */
export async function migrateAll(
  options: MigrateOptions = {},
): Promise<{ migrated: string[]; failed: string[]; owned: string[] }> {
  const migrated: string[] = []
  const failed: string[] = []
  const owned: string[] = []
  for (const id of await listProjectIds()) {
    try {
      if (await migrateProject(id)) migrated.push(id)
      await migrateBriefInputs(id)
      if (options.ownerId && (await migrateOwner(id, options.ownerId, options.adoptFrom))) owned.push(id)
    } catch (err) {
      failed.push(id)
      // eslint-disable-next-line no-console
      console.error(`[migrate] ${id} could not be migrated`, err)
    }
  }
  if (migrated.length > 0) {
    // eslint-disable-next-line no-console
    console.log(`[migrate] ${migrated.length} projects migrated to v2 artifacts`)
  }
  if (owned.length > 0) {
    // eslint-disable-next-line no-console
    console.log(`[migrate] Assigned ${owned.length} unowned videos to ${options.ownerId}.`)
  }
  return { migrated, failed, owned }
}

/**
 * Gives a video from before there were owners to `ownerId`.
 *
 * Idempotent, like everything here: a video that already has an owner is left
 * alone, so this can run at every boot. Returns whether it changed anything.
 */
export async function migrateOwner(
  projectId: string,
  ownerId: string,
  adoptFrom: string[] = [],
): Promise<boolean> {
  const brief = await readArtifact(projectId, 'brief')
  // A directory with no brief is not a video; nothing lists it, nothing to own.
  if (!brief) return false
  const meta = await readMeta(projectId)
  if (meta?.ownerId && !adoptFrom.includes(meta.ownerId)) return false
  if (meta?.ownerId === ownerId) return false
  // Some old videos have a brief and no meta.json; they keep their own date.
  await setOwner(projectId, ownerId, brief.producedBy.at)
  return true
}

/** Preserve which brief was used, including already-stale legacy artifacts. */
async function migrateBriefInputs(projectId: string): Promise<void> {
  const brief = await readArtifact(projectId, 'brief')
  if (!brief) return
  for (const kind of ['research', 'script'] as const) {
    const artifact = await readArtifact(projectId, kind)
    const recorded = artifact?.inputs.brief
    if (!artifact || !recorded || recorded.startsWith('brief-content:')) continue
    let source = brief.hash === recorded ? brief : null
    if (!source) {
      for (const version of await listHistory(projectId, 'brief')) {
        const historical = await readHistory(projectId, 'brief', version)
        if (historical?.hash === recorded) { source = historical; break }
      }
    }
    if (!source) continue // Unknown provenance must remain stale.
    await saveArtifact(projectId, {
      kind, body: artifact.body, producedBy: { tool: 'migrate-brief-inputs' },
      rawInputs: { ...artifact.inputs, brief: briefContentHash(source.body) },
    })
  }
}
