import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { ARTIFACT_KINDS } from '../../shared/types'
import type {
  ArtifactBodies,
  ArtifactKind,
  ArtifactOf,
  ArtifactSet,
  Envelope,
  ProducedBy,
} from '../../shared/types'
import { PROJECTS_DIR, isProjectId, projectDir, projectFile } from '../lib/paths'
import { checkActivity } from '../lib/activity'
import { invalidateProjectBytes } from '../lib/storage'
import { writeAtomic } from '../lib/atomic-write'
import { isMissingFile, readJsonOrNull } from '../lib/read-json'


/**
 * The artifact layer: one file per kind, each in the same envelope.
 *
 * Everything a stage needs to be judged is in the envelope, so "out of date"
 * is a comparison of hashes rather than a question for a model. Writes are
 * atomic (tmp → rename), serialised per project, and every overwrite leaves
 * the previous version behind in `history/`.
 */

/**
 * Which artifacts a kind is allowed to read. `inputs` is filled from this list
 * at save time, which is what makes the staleness check total: a tool cannot
 * forget to declare an upstream it in fact depends on.
 */
const UPSTREAM: Record<ArtifactKind, ArtifactKind[]> = {
  brief: [],
  research: ['brief'],
  script: ['brief', 'research'],
  beats: ['script'],
  assets: ['beats'],
  audio: ['beats'],
  render: ['beats', 'assets', 'audio'],
}

export interface ProjectMeta {
  id: string
  createdAt: string
  updatedAt: string
  /**
   * The user this video belongs to. A video without one belongs to nobody and
   * is shown to nobody — see `migrateOwner` for how the old ones get theirs.
   */
  ownerId?: string
}

/* ---------------------------------------------------------------- hashing */

/**
 * JSON with every object key sorted and every `undefined` dropped, so two
 * bodies that mean the same thing hash the same whatever order they were
 * built in.
 */
export function canonicalJson(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v === undefined ? null : v
    if (Array.isArray(v)) return v.map(walk)
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(v as Record<string, unknown>).sort()) {
      const child = (v as Record<string, unknown>)[key]
      if (child === undefined) continue
      out[key] = walk(child)
    }
    return out
  }
  return JSON.stringify(walk(value))
}

export function hashBody(body: unknown): string {
  return `sha256:${crypto.createHash('sha256').update(canonicalJson(body)).digest('hex')}`
}

/**
 * Voice belongs to audio; research and script depend only on the content.
 *
 * `yolo` is gone from `BriefBody`, but briefs written before it was removed
 * still carry the key on disk. It is dropped here as it always was, so those
 * videos' stages do not all turn stale the first time they are opened.
 *
 * The references and their tags (now kept on each reference; the brief-wide
 * `tags` of older briefs is still dropped here) are only something to look at: adding one
 * must not send the research and the script back to be rebuilt — nor must
 * what the AI remembers about its own searches (`droppedRefs`, `refsFind`).
 *
 * `research` (whether to look things up) is gone too: every video researches.
 * Briefs saved before still carry it and are not rewritten, so it is dropped
 * here, and `briefContentMatches` still accepts the hashes recorded with it.
 */
function briefContent(body: ArtifactBodies['brief']): Record<string, unknown> {
  const {
    voice: _voice,
    yolo: _yolo,
    tags: _tags,
    references: _references,
    referencePlan: _referencePlan,
    droppedRefs: _dropped,
    refsFind: _find,
    research: _research,
    ...content
  } = body as ArtifactBodies['brief'] & { yolo?: boolean; research?: boolean; tags?: unknown }
  return content
}

export function briefContentHash(body: ArtifactBodies['brief']): string {
  return `brief-content:${hashBody(briefContent(body))}`
}

/**
 * Whether a recorded brief hash still describes this brief. A hash recorded
 * while the brief still had `research` was taken with it, so the content with
 * either value is the same brief, and the research and the script built on it
 * stay done.
 */
export function briefContentMatches(body: ArtifactBodies['brief'], recorded: string): boolean {
  const content = briefContent(body)
  return [content, { ...content, research: true }, { ...content, research: false }].some((c) => `brief-content:${hashBody(c)}` === recorded)
}

/* ------------------------------------------------------------------ paths */

function artifactPath(projectId: string, kind: ArtifactKind): string {
  return projectFile(projectId, `${kind}.json`)
}

function historyPath(projectId: string, kind: ArtifactKind, version: number): string {
  return projectFile(projectId, path.join('history', `${kind}.${version}.json`))
}

function metaPath(projectId: string): string {
  return projectFile(projectId, 'meta.json')
}

/* --------------------------------------------------------------- locking */

/** Serialises writes per project so two saves never interleave. */
const chains = new Map<string, Promise<unknown>>()

function chain<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(id) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  chains.set(
    id,
    next.catch(() => undefined),
  )
  return next
}

/* ------------------------------------------------------------------ reads */

export async function readArtifact<K extends ArtifactKind>(
  projectId: string,
  kind: K,
): Promise<ArtifactOf<K> | null> {
  // `null` only when the file is not there: a read that failed is thrown, never
  // taken for a missing brief (a 404 for the whole video) or a version 0.
  return readJsonOrNull<ArtifactOf<K>>(artifactPath(projectId, kind))
}

/** Every artifact the project currently has, in one read. */
export async function readArtifacts(projectId: string): Promise<ArtifactSet> {
  const out: ArtifactSet = {}
  await Promise.all(
    ARTIFACT_KINDS.map(async (kind) => {
      const envelope = await readArtifact(projectId, kind)
      // The index signature is per-kind; this assignment is checked by the
      // readArtifact<K> above and cannot be expressed without a cast.
      if (envelope) (out as Record<string, unknown>)[kind] = envelope
    }),
  )
  return out
}

/** The versions kept under `history/` for one kind, oldest first. */
export async function listHistory(
  projectId: string,
  kind: ArtifactKind,
): Promise<number[]> {
  let entries: string[]
  try {
    entries = await fs.readdir(projectFile(projectId, 'history'))
  } catch (err) {
    if (isMissingFile(err)) return []
    throw err
  }
  return entries
    .map((name) => new RegExp(`^${kind}\\.(\\d+)\\.json$`).exec(name))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b)
}

export async function readHistory<K extends ArtifactKind>(
  projectId: string,
  kind: K,
  version: number,
): Promise<ArtifactOf<K> | null> {
  return readJsonOrNull<ArtifactOf<K>>(historyPath(projectId, kind, version))
}

/* ----------------------------------------------------------------- writes */

export interface SaveInput<K extends ArtifactKind> {
  kind: K
  body: ArtifactBodies[K]
  producedBy: Omit<ProducedBy, 'at'> & { at?: string }
  /**
   * The upstreams that were read. Defaults to `UPSTREAM[kind]`, minus the ones
   * that do not exist yet (and minus `research` when the brief says not to
   * research at all).
   */
  inputs?: ArtifactKind[]
  /**
   * The recorded hashes, verbatim. A *partial* edit — renaming one caption,
   * moving one scene — must carry the inputs the artifact already had: reading
   * them fresh would quietly declare the scenes up to date with a script they
   * were never rebuilt from.
   */
  rawInputs?: Partial<Record<ArtifactKind, string>>
}

/**
 * Saves one artifact and returns the envelope that is now on disk.
 *
 * Re-running a stage whose inputs have not moved is a no-op: the body hashes
 * the same, the inputs hash the same, and the version stays where it was. That
 * is what "running a step twice changes nothing" means in practice.
 */
export async function saveArtifact<K extends ArtifactKind>(
  projectId: string,
  input: SaveInput<K>,
): Promise<ArtifactOf<K>> {
  return chain(projectId, () => (saveLocked(projectId, input)))
}

/**
 * Read → change → save, all inside the project's lock.
 *
 * `assets` and `audio` are written one beat at a time by three workers at
 * once, and a plain read-then-save loses items: two workers read the same map,
 * each adds its own entry, and the second write drops the first. The merge has
 * to happen where the write is serialised, which is here.
 */
export async function updateArtifact<K extends ArtifactKind>(
  projectId: string,
  kind: K,
  producedBy: SaveInput<K>['producedBy'],
  mutate: (
    current: ArtifactBodies[K] | undefined,
  ) => ArtifactBodies[K] | Promise<ArtifactBodies[K]>,
  options: {
    inputs?: ArtifactKind[]
    rawInputs?: Partial<Record<ArtifactKind, string>>
    /**
     * Keep the `inputs` the artifact already recorded. A tidy-up — dropping the
     * picture of a scene that was deleted — is not a rebuild, and re-reading
     * the upstream would declare the pictures rebuilt from a storyboard nobody
     * has drawn from yet.
     */
    keepInputs?: boolean
  } = {},
): Promise<ArtifactOf<K>> {
  return chain(projectId, async () => {
    checkActivity()
    const current = await readArtifact(projectId, kind)
    const body = await mutate(current?.body)
    const { keepInputs, ...rest } = options
    const rawInputs = rest.rawInputs ?? (keepInputs ? current?.inputs : undefined)
    return saveLocked(projectId, { kind, body, producedBy, ...rest, rawInputs })
  })
}

/**
 * Moves one upstream hash an artifact recorded to a new one, and nothing else:
 * the body stays as it is (its hash does not change).
 *
 * The voice tidy-up re-points a voice from WAV to MP3. That changes
 * the audio/assets body without changing what the work means, so a render made
 * from the old hash is not out of date. Only the artifact that recorded exactly
 * `from` is touched: one already built from something else (out of date for a
 * reason of its own) is left alone instead of being called fresh.
 *
 * Returns the saved artifact, or null when nothing recorded `from`.
 */
export async function refreshInput<K extends ArtifactKind>(
  projectId: string,
  kind: K,
  upstream: ArtifactKind,
  from: string,
  to: string,
): Promise<ArtifactOf<K> | null> {
  if (from === to) return null
  const producedBy = { tool: 'audio_compact' }

  return chain(projectId, async () => {
    checkActivity()
    const current = await readArtifact(projectId, kind)
    if (!current || current.inputs[upstream] !== from) return null
    return saveLocked(
      projectId,
      { kind, body: current.body, producedBy, rawInputs: { ...current.inputs, [upstream]: to } },
    )
  })
}

async function saveLocked<K extends ArtifactKind>(
  projectId: string,
  input: SaveInput<K>,
): Promise<ArtifactOf<K>> {
  checkActivity()
  {
    const current = await readArtifact(projectId, input.kind)
    const inputs =
      input.rawInputs ?? (await collectInputs(projectId, input.kind, input.inputs))
    const hash = hashBody(input.body)

    if (
      current &&
      current.hash === hash &&
      canonicalJson(current.inputs) === canonicalJson(inputs)
    ) {
      return current
    }

    const version = (current?.version ?? 0) + 1
    const envelope: ArtifactOf<K> = {
      kind: input.kind,
      version,
      hash,
      inputs,
      producedBy: { ...input.producedBy, at: input.producedBy.at ?? new Date().toISOString() },
      body: input.body,
    } as ArtifactOf<K>

    if (current) {
      await writeAtomic(
        historyPath(projectId, input.kind, current.version),
        JSON.stringify(current, null, 2),
      )
    }
    checkActivity()
    await writeAtomic(artifactPath(projectId, input.kind), JSON.stringify(envelope, null, 2))
    await touchMetaLocked(projectId)
    notifySaved(projectId, envelope as Envelope)
    return envelope
  }
}
type ScenePart = 'beats' | 'assets' | 'audio'
type SceneWrite = { [K in ScenePart]: SaveInput<K> }[ScenePart]

export function updateSceneParts(projectId: string, prepare: (current: ArtifactSet) => SceneWrite[]) {
  return chain(projectId, async () => {
    checkActivity()
    const versions: Partial<Record<ScenePart, number>> = {}
    const writes = prepare(await readArtifacts(projectId))
    for (const input of writes) versions[input.kind] = (await saveLocked(projectId, input)).version
    return versions
  })
}


/** The hashes of the upstreams this artifact was built from. */
async function collectInputs(
  projectId: string,
  kind: ArtifactKind,
  declared?: ArtifactKind[],
  read: (kind: ArtifactKind) => Promise<Envelope | null> = (k) => readArtifact(projectId, k),
): Promise<Partial<Record<ArtifactKind, string>>> {
  const wanted = declared ?? UPSTREAM[kind]
  const out: Partial<Record<ArtifactKind, string>> = {}
  for (const upstream of wanted) {
    const envelope = await read(upstream)
    if (envelope) out[upstream] = upstream === 'brief' && (kind === 'research' || kind === 'script')
      ? briefContentHash((envelope as ArtifactOf<'brief'>).body)
      : envelope.hash
  }
  return out
}

export async function deleteArtifact(
  projectId: string,
  kind: ArtifactKind,
): Promise<boolean> {

  return chain(projectId, async () => {
    const current = await readArtifact(projectId, kind)
    if (!current) return false
    await writeAtomic(
      historyPath(projectId, kind, current.version),
      JSON.stringify(current, null, 2),
    )
    await fs.rm(artifactPath(projectId, kind), { force: true })
    await touchMetaLocked(projectId)
    notifyRemoved(projectId, kind)
    return true
  })
}

export async function purgeVersion(projectId: string, kind: ArtifactKind, version: number): Promise<void> {

  await fs.rm(historyPath(projectId, kind, version), { force: true })
}
/* ------------------------------------------------------------------- meta */

export async function readMeta(projectId: string): Promise<ProjectMeta | null> {
  return readJsonOrNull<ProjectMeta>(metaPath(projectId))
}

async function touchMetaLocked(projectId: string): Promise<ProjectMeta> {
  const now = new Date().toISOString()
  // A meta.json that could not be read throws here: writing a fresh one in its
  // place would drop the owner, and the video would be nobody's for good.
  const current = await readMeta(projectId)
  // Carried over whole: this runs on every save, and rebuilding the object
  // from the fields it knows about is how an owner would silently disappear.
  const meta: ProjectMeta = {
    ...current,
    id: projectId,
    createdAt: current?.createdAt ?? now,
    updatedAt: now,
  }
  await writeAtomic(metaPath(projectId), JSON.stringify(meta, null, 2))
  invalidateProjectBytes(projectId)
  return meta
}

/** Marks the project as changed (a chat message counts, not only an artifact). */
export async function touchProject(projectId: string): Promise<ProjectMeta> {

  return chain(projectId, () => touchMetaLocked(projectId))
}

/* ------------------------------------------------------- project lifecycle */

export async function createProjectDir(projectId: string, ownerId?: string): Promise<ProjectMeta> {
  await fs.mkdir(projectDir(projectId), { recursive: true })
  if (ownerId) return setOwner(projectId, ownerId)
  return touchProject(projectId)
}

/** Hands the video to `ownerId`. Inside the project's lock, like every other write to `meta.json`. */
export async function setOwner(
  projectId: string,
  ownerId: string,
  /** The dates to record when there is no `meta.json` yet (an old video's own, not today's). */
  fallbackAt?: string,
): Promise<ProjectMeta> {

  return chain(projectId, async () => {
    const now = fallbackAt ?? new Date().toISOString()
    const current = await readMeta(projectId)
    const meta: ProjectMeta = {
      ...current,
      id: projectId,
      createdAt: current?.createdAt ?? now,
      updatedAt: current?.updatedAt ?? now,
      ownerId,
    }
    await writeAtomic(metaPath(projectId), JSON.stringify(meta, null, 2))
    return meta
  })
}


export async function listProjectIds(): Promise<string[]> {
  try {
    const entries = await fs.readdir(PROJECTS_DIR, { withFileTypes: true })
    // A folder whose name cannot be a video's is not one: reading it as a video
    // fails (`bad_path`), and that failure is no longer taken for "no video".
    return entries.filter((e) => e.isDirectory() && isProjectId(e.name)).map((e) => e.name)
  } catch (err) {
    if (isMissingFile(err)) return []
    throw err
  }
}

export async function deleteProject(projectId: string): Promise<void> {
  await chain(projectId, async () => {
    // The records go first (the artifacts, then the chats and the rest).
    // A job still writing into the folder can make one pass end with ENOTEMPTY; the next finds it empty.
    await fs.rm(projectDir(projectId), { recursive: true, force: true, maxRetries: 3 })
    invalidateProjectBytes(projectId)
  })
}
const startErrorPath = (projectId: string): string => projectFile(projectId, 'start-error.json')

export async function readStartError(projectId: string): Promise<string | undefined> {
  return fs.readFile(startErrorPath(projectId), 'utf8').then((raw) => (JSON.parse(raw) as { message: string }).message).catch(() => undefined)
}

export async function writeStartError(projectId: string, message: string): Promise<void> {
  await writeAtomic(startErrorPath(projectId), JSON.stringify({ message }))
}

export async function clearStartError(projectId: string): Promise<void> {
  await fs.rm(startErrorPath(projectId), { force: true }).catch(() => undefined)
}
type SavedListener = (projectId: string, envelope: Envelope) => void
const savedListeners: SavedListener[] = []

type RemovedListener = (projectId: string, kind: ArtifactKind) => void
const removedListeners: RemovedListener[] = []

/** Set by the server so every save can reach the SSE streams. */
export function onArtifactSaved(fn: SavedListener): void {
  savedListeners.push(fn)
}

function notifySaved(projectId: string, envelope: Envelope): void {
  for (const fn of savedListeners) {
    try {
      fn(projectId, envelope)
    } catch {
      /* a broken listener must not fail the save */
    }
  }
}

/** Set by the server so a deletion moves the rail the same way a save does. */
export function onArtifactRemoved(fn: RemovedListener): void {
  removedListeners.push(fn)
}

function notifyRemoved(projectId: string, kind: ArtifactKind): void {
  for (const fn of removedListeners) {
    try {
      fn(projectId, kind)
    } catch {
      /* a broken listener must not fail a deletion */
    }
  }
}

