import { fitMesh, readMeshParts } from './mesh-art'
import { partsModel } from './parts-glb'
import { fitPaths, parsePath } from './svg-path'
import { BUILTIN_MODELS, OBJECT_KINDS } from './types'
import type { BuiltinModel, ClipObject, MeshPart, ModelArt, ModelWeight, ObjectArt, ObjectKind, Track, TrackKind } from './types'

/**
 * The 2D / 3D objects a clip can hold: what a new one looks like and how a stored one is read.
 * An object is drawn from the art the AI made out of a sentence (SVG paths, or a 3D model), not picked from a shelf.
 * Works made before that hold a shape name and a colour name; they are read into the same art here, so they look the same.
 * Where an object stands and how big it is belong to its clip (`x`・`y`・`w`, shared/clips.ts).
 * The screen, the agent's ops and the export all read them through here.
 */

export function isObjectKind(kind: TrackKind): kind is ObjectKind {
  return (OBJECT_KINDS as readonly string[]).includes(kind)
}

/**
 * Where a new object track goes by default: just behind the captions track, so
 * a big 3D ball never hides the captions. With no captions track it goes in
 * front, like every added track. (The person can still move it anywhere.)
 */
export function objectInsertIndex(tracks: readonly Pick<Track, 'base'>[]): number {
  const caption = tracks.findIndex((t) => t.base === 'caption')
  return caption < 0 ? 0 : caption + 1
}

/** The smallest and largest an object may be when it is dragged on the picture (a share of the picture's width). */
export const OBJECT_SIZE = { min: 0.05, max: 1 } as const

/**
 * The 3D memory limits, decided from xinema's measurements (peak RSS ≈ 350 MiB plus 1.6〜3 times the
 * estimate) and the 3 GiB of an export image: the runtime may use 512 MiB plus 280 MiB overhead in an export, and
 * 512 MiB in the browser (xinema's own default: its runtime overhead alone is 280 MiB, so a smaller limit would
 * hide every model). One model is kept at 96 MiB or less, and all models shown at once must fit in 192 MiB.
 */
export const MODEL_LIMITS = {
  /** The most one stored model may weigh (estimated bytes). */
  oneBytes: 96 * 1024 * 1024,
  /** The most triangles kept from one uploaded model. */
  oneTriangles: 500_000,
  /** The most all models shown at the same time in one work may weigh together. */
  shownBytes: 192 * 1024 * 1024,
  /** The memory the 3D runtime may use in the browser preview. */
  browserMemoryBytes: 512 * 1024 * 1024,
  /** The memory the 3D runtime may use in an export. */
  exportMemoryBytes: 512 * 1024 * 1024,
  /** The runtime's own overhead (the renderer, the target …) during an export. */
  exportOverheadBytes: 280 * 1024 * 1024,
} as const

/** The most paths an AI take holds (the standard way writes a few big paths). */
const MAX_PATHS = 8

/**
 * The most paths an old uploaded SVG may hold. SVG files are now kept as a sanitized drawing and drawn into a PNG,
 * so nothing writes `{ paths }` from an SVG any more; this only lets a work saved before that still be read.
 */
const MAX_STORED_PATHS = 400

/* ------------------------------------------------ the old shapes (read only; nothing writes them any more) */

/** The picture's palette, as it was when the old shapes were stored (verified against the design tokens in a test). */
export const OLD_PALETTE: Record<string, string> = {
  ochre: '#d9a441',
  vermilion: '#e2542f',
  teal: '#3f6f73',
  sage: '#8fa58a',
  rose: '#d9a7a0',
  sky: '#a9c2cf',
  cream: '#f4f5f7',
}

/** The old flat shapes' outlines (a 0..100 box). */
const OLD_FLAT: Record<string, string> = {
  star: 'M50 6l12.4 27.8 30.2 3.2-22.6 20.4 6.4 29.8L50 72 23.6 87.2 30 57.4 7.4 37l30.2-3.2z',
  circle: 'M50 8a42 42 0 1 1 0 84a42 42 0 1 1 0-84z',
  heart: 'M50 88C22 68 6 52 6 32a22 22 0 0 1 44-6a22 22 0 0 1 44 6c0 20-16 36-44 56z',
  arrow: 'M6 38h52V16l36 34-36 34V62H6z',
}
const oldArts = new Map<string, ObjectArt>()

/** The art an old `{shape, color}` stands for (null when the shape is not one the kind had). */
function oldArt(kind: ObjectKind, shape: unknown, color: unknown): ObjectArt | null {
  const fill = OLD_PALETTE[color as string] ?? OLD_PALETTE.ochre!
  const key = `${kind} ${String(shape)} ${fill}`
  let art = oldArts.get(key)
  if (kind === 'object2d') {
    const flat = OLD_FLAT[shape as string]
    if (!flat) return null
    art ??= { paths: [{ d: flat, fill }] }
  } else {
    const solid = typeof shape === 'string' ? `builtin:${shape}` : ''
    if (!(BUILTIN_MODELS as readonly string[]).includes(solid)) return null
    art ??= { model: { src: solid as BuiltinModel, color: fill } }
  }
  oldArts.set(key, art)
  return art
}

/* ------------------------------------------------ reading */

const HEX = /^#[0-9a-fA-F]{6}$/

function readPaths(raw: unknown): { d: string; fill: string }[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_STORED_PATHS) return null
  const out: { d: string; fill: string }[] = []
  for (const p of raw as Record<string, unknown>[]) {
    if (!p || typeof p !== 'object' || typeof p.d !== 'string' || typeof p.fill !== 'string' || !HEX.test(p.fill) || !parsePath(p.d)) return null
    out.push({ d: p.d, fill: p.fill.toLowerCase() })
  }
  return out
}

/** The model shapes a stored object may point at: a built-in, a project file, or a data URL. */
const BUILTIN = new Set<string>(BUILTIN_MODELS)
const MODEL_FILE = /^(assets|objects)\/[\w.-]+$/
const MODEL_DATA = /^data:model\/gltf-binary;base64,[A-Za-z0-9+/=]+$/
const CLIP_NAME_MAX = 120
const CLIPS_MAX = 64
const WEIGHT_MAX = 4_000_000_000

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const inRange = (v: unknown, min: number, max: number): v is number => finite(v) && v >= min && v <= max

const DATA_GLB = 'data:model/gltf-binary;base64,'
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_VALUES = new Map([...BASE64_CHARS].map((ch, i) => [ch, i]))

function base64Slice(text: string, byteStart: number, byteEnd: number): Uint8Array | null {
  const first = Math.floor(byteStart / 3) * 4
  const last = Math.ceil(byteEnd / 3) * 4
  const out: number[] = []
  for (let at = first; at < last; at += 4) {
    let n = 0
    for (let k = 0; k < 4; k++) {
      const value = B64_VALUES.get(text[at + k]!)
      if (value === undefined && text[at + k] !== '=') return null
      n = (n << 6) | (value ?? 0)
    }
    const bytes = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    for (let k = 0; k < 3; k++) {
      const index = (at / 4) * 3 + k
      if (index >= byteStart && index < byteEnd) out.push(bytes[k]!)
    }
  }
  return Uint8Array.from(out)
}

function u32le(bytes: Uint8Array, at: number): number {
  return (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0
}

function dataGlbClipNames(src: string): string[] | undefined {
  if (!src.startsWith(DATA_GLB)) return undefined
  try {
    const data = src.slice(DATA_GLB.length)
    const head = base64Slice(data, 0, 20)
    if (!head || head.byteLength < 20 || u32le(head, 0) !== 0x46546c67 || u32le(head, 4) !== 2 || u32le(head, 16) !== 0x4e4f534a) return undefined
    const length = u32le(head, 12)
    if (length <= 0 || length > 64 * 1024 * 1024) return undefined
    const bytes = base64Slice(data, 20, 20 + length)
    if (!bytes || bytes.byteLength < length) return undefined
    const gl = JSON.parse(new TextDecoder().decode(bytes)) as { animations?: { name?: unknown }[] }
    if (!Array.isArray(gl.animations)) return []
    return [...new Set(gl.animations.map((a) => a.name).filter((n): n is string => typeof n === 'string' && n.length > 0 && n.length <= CLIP_NAME_MAX))].slice(0, CLIPS_MAX)
  } catch {
    return undefined
  }
}

function readCamera(raw: unknown): ModelArt['camera'] {
  if (!raw || typeof raw !== 'object') return undefined
  const c = raw as Record<string, unknown>
  const out: NonNullable<ModelArt['camera']> = {}
  if (inRange(c.yaw, -360, 360)) out.yaw = c.yaw
  if (inRange(c.pitch, -90, 90)) out.pitch = c.pitch
  if (inRange(c.distance, 0.1, 20)) out.distance = c.distance
  if (inRange(c.fov, 10, 120)) out.fov = c.fov
  return Object.keys(out).length ? out : undefined
}

const CSS_COLOR = /^#(?:[0-9a-fA-F]{3,8})$/

function readLight(raw: unknown): ModelArt['light'] {
  if (!raw || typeof raw !== 'object') return undefined
  const l = raw as Record<string, unknown>
  const out: NonNullable<ModelArt['light']> = {}
  if (typeof l.sky === 'string' && CSS_COLOR.test(l.sky)) out.sky = l.sky
  if (typeof l.ground === 'string' && CSS_COLOR.test(l.ground)) out.ground = l.ground
  if (inRange(l.hemisphere, 0, 20)) out.hemisphere = l.hemisphere
  if (inRange(l.directional, 0, 50)) out.directional = l.directional
  if (Array.isArray(l.direction) && l.direction.length === 3 && l.direction.every((v) => finite(v) && Math.abs(v) <= 100)) out.direction = l.direction as [number, number, number]
  return Object.keys(out).length ? out : undefined
}

/** A stored 3D model, or null when it can not be drawn (a bad source, a clip name that is too long …). */
function readModel(raw: unknown): ModelArt | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  if (typeof m.src !== 'string') return null
  const src = m.src
  if (!BUILTIN.has(src) && !MODEL_FILE.test(src) && !MODEL_DATA.test(src)) return null
  const out: ModelArt = { src }
  if (typeof m.color === 'string' && CSS_COLOR.test(m.color)) out.color = m.color
  if (typeof m.clip === 'string' && m.clip.length > 0 && m.clip.length <= CLIP_NAME_MAX) out.clip = m.clip
  if (m.loop === true) out.loop = true
  const camera = readCamera(m.camera)
  if (camera) out.camera = camera
  const light = readLight(m.light)
  if (light) out.light = light
  const storedClips = Array.isArray(m.clips)
    ? m.clips.filter((c): c is string => typeof c === 'string' && c.length > 0 && c.length <= CLIP_NAME_MAX).slice(0, CLIPS_MAX)
    : undefined
  const clips = storedClips ?? dataGlbClipNames(src)
  if (clips) {
    out.clips = clips
    if (out.clip && !clips.includes(out.clip)) delete out.clip
  } else delete out.clip
  if (typeof m.thumb === 'string' && /^assets\/[\w.-]+$/.test(m.thumb)) out.thumb = m.thumb
  const w = m.weight as Record<string, unknown> | undefined
  if (w && typeof w === 'object' && inRange(w.triangles, 0, WEIGHT_MAX) && inRange(w.texturePixels, 0, WEIGHT_MAX) && inRange(w.estimatedBytes, 0, WEIGHT_MAX)) {
    out.weight = { triangles: w.triangles, texturePixels: w.texturePixels, estimatedBytes: w.estimatedBytes }
  }
  return out
}

const starts = new Map<ObjectKind, ClipObject>()
const reads = new WeakMap<object, ClipObject>()

/** The object a new clip of this kind holds, so the preview shows something right away (the old first shape, in ochre). */
export function startObject(kind: ObjectKind): ClipObject {
  let start = starts.get(kind)
  if (!start) {
    start = { ...oldArt(kind, kind === 'object2d' ? 'star' : 'orb', 'ochre')! }
    starts.set(kind, start)
  }
  return start
}

/**
 * A stored object, read for its kind. Old `{shape, color}` becomes the same art it always drew; art that can not be read
 * (a path that does not parse, a face that points off its vertices, art of the other kind) falls back to the kind's start.
 * The result is the same object each time for the same stored one, so the drawing can cache by identity.
 */
export function objectOf(kind: ObjectKind, raw: unknown): ClipObject {
  if (!raw || typeof raw !== 'object') return startObject(kind)
  const known = reads.get(raw)
  if (known) return known
  const r = raw as Record<string, unknown>
  let art: ObjectArt | null = null
  if (kind === 'object2d' && 'paths' in r) {
    const paths = readPaths(r.paths)
    if (paths) art = { paths }
  } else if (kind === 'object2d' && 'raster' in r) {
    const raster = r.raster as Record<string, unknown> | undefined
    if (
      raster && typeof raster === 'object' && typeof raster.file === 'string' && /^assets\/[\w.-]+$/.test(raster.file) &&
      typeof raster.width === 'number' && typeof raster.height === 'number' && raster.width > 0 && raster.height > 0
    ) art = { raster: { file: raster.file, width: raster.width, height: raster.height } }
  } else if (kind === 'object3d' && 'model' in r) {
    const model = readModel(r.model)
    if (model) art = { model }
  } else if (kind === 'object3d' && 'parts' in r) {
    const parts: MeshPart[] | null = readMeshParts(r.parts)
    if (parts) art = { model: partsModel(parts) }
  } else if ('shape' in r) art = oldArt(kind, r.shape, r.color)
  const prompt = typeof r.prompt === 'string' && r.prompt.length > 0 ? r.prompt.slice(0, 400) : undefined
  const sourceRaw = r.source as Record<string, unknown> | undefined
  const source =
    sourceRaw && typeof sourceRaw === 'object' && typeof sourceRaw.file === 'string' && /^assets\/[\w.-]+$/.test(sourceRaw.file) && typeof sourceRaw.name === 'string' &&
    typeof sourceRaw.format === 'string' && ['svg', 'png', 'glb', 'gltf'].includes(sourceRaw.format)
      ? { file: sourceRaw.file, name: sourceRaw.name.slice(0, 255), format: sourceRaw.format as NonNullable<ClipObject['source']>['format'] }
      : undefined
  const read: ClipObject = art ? { ...art, ...(prompt ? { prompt } : {}), ...(source ? { source } : {}) } : startObject(kind)
  reads.set(raw, read)
  return read
}

/**
 * One take the AI wrote, made ready to draw: a 2D take's paths are fitted into the 0..100 box, a 3D take's faces are
 * sized, centred and wound outward, then packed into a small GLB model. Returns null for a take that can not be read
 * (the caller drops it).
 */
export function fitArt(kind: ObjectKind, raw: unknown): ObjectArt | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (kind === 'object3d') {
    const parts = fitMesh(r)
    return parts ? { model: partsModel(parts) } : null
  }
  if (!Array.isArray(r.paths) || r.paths.length === 0 || r.paths.length > MAX_PATHS) return null
  const given = r.paths as Record<string, unknown>[]
  if (!given.every((p) => p && typeof p.d === 'string' && typeof p.fill === 'string' && HEX.test(p.fill))) return null
  const fitted = fitPaths(given.map((p) => p.d as string))
  if (!fitted) return null
  return { paths: fitted.map((d, i) => ({ d, fill: (given[i]!.fill as string).toLowerCase() })) }
}

/** A change to a model's look: the motion, its loop, the camera and the light. A null clears. */
export interface ModelLook {
  clip?: string | null
  loop?: boolean
  camera?: ModelArt['camera'] | null
  light?: ModelArt['light'] | null
}

/**
 * The model with a look change applied (null when a value is not valid):
 * `clip: null` goes back to the first motion, `loop: false` stops looping,
 * `camera: null` / `light: null` go back to the fitted camera and the default light.
 * The source, colour, weight and picture do not change.
 */
export function withModelLook(model: ModelArt, look: ModelLook): ModelArt | null {
  const out: ModelArt = { ...model }
  if (look.clip !== undefined) {
    if (look.clip === null) delete out.clip
    else if (look.clip.length > 0 && look.clip.length <= CLIP_NAME_MAX) {
      if (model.clips && !model.clips.includes(look.clip)) return null
      out.clip = look.clip
    } else return null
  }
  if (look.loop !== undefined) {
    if (look.loop) out.loop = true
    else delete out.loop
  }
  if (look.camera !== undefined) {
    if (look.camera === null) delete out.camera
    else if (Object.keys(look.camera).length > 0) {
      const camera = readCamera({ ...model.camera, ...look.camera })
      if (!camera) return null
      out.camera = camera
    }
  }
  if (look.light !== undefined) {
    if (look.light === null) delete out.light
    else if (Object.keys(look.light).length > 0) {
      const light = readLight({ ...model.light, ...look.light })
      if (!light) return null
      out.light = light
    }
  }
  return out
}

/**
 * The models that are shown at the same moment and weigh the most together:
 * a clip counts from its start to its end (no end = the whole work), and touching
 * clips do not overlap. Built-in shapes and models with no measured weight count 0.
 * The caller adds them up (xinema's `sumModelWeights`) and compares with `MODEL_LIMITS.shownBytes`.
 */
export function shownModelWeights(tracks: readonly Track[]): ModelWeight[] {
  const items: { from: number; to: number; weight: ModelWeight }[] = []
  for (const track of tracks) {
    if (!isObjectKind(track.kind)) continue
    for (const clip of track.clips ?? []) {
      const art = objectOf(track.kind, clip.object)
      const weight = 'model' in art ? art.model.weight : undefined
      if (!weight || weight.estimatedBytes <= 0) continue
      items.push({ from: clip.fromSec ?? 0, to: clip.toSec ?? Number.POSITIVE_INFINITY, weight })
    }
  }
  let best: ModelWeight[] = []
  let bestBytes = 0
  // The set only changes at a start or an end, and the most is reached right after a start.
  for (const at of new Set(items.map((item) => item.from))) {
    const active = items.filter((item) => item.from <= at && at < item.to).map((item) => item.weight)
    const bytes = active.reduce((sum, weight) => sum + weight.estimatedBytes, 0)
    if (bytes > bestBytes) {
      bestBytes = bytes
      best = active
    }
  }
  return best
}

/** Whether a work has a 3D object to draw (so the export needs xinema's model platform). */
export function hasModel(tracks: readonly Track[]): boolean {
  return tracks.some((track) => track.kind === 'object3d' && (track.clips ?? []).length > 0)
}
/** How many candidates one sentence makes. */
export const OBJECT_CANDIDATES = 4

/** The longest sentence the screen and the agent may give. */
export const OBJECT_PROMPT_MAX = 200
