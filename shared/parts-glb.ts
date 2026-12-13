import type { MeshPart, ModelArt, ModelWeight } from './types'

/**
 * The AI's 3D take (mesh parts) as a small GLB, so xinema's `model` node can draw it.
 *
 * A take used to be drawn as flat polygons (video/solid.ts). Now every 3D object is a model:
 * each part becomes one node with its own colour material, and the part's slow turn becomes a
 * baked `turn` clip (TURN_SECONDS long, looping). Old works that stored parts are read the same
 * way, so they keep their shape without a data migration.
 */

/** The name of the baked turning clip, and its length in seconds. */
const TURN_CLIP = 'turn'
const TURN_SECONDS = 8
/** Keyframes per second of the baked clip. */
const TURN_STEP = 0.5

const MAGIC = 0x46546c67
const JSON_TYPE = 0x4e4f534a
const BIN_TYPE = 0x004e4942
const FLOAT = 5126
const UNSIGNED_SHORT = 5123
const UNSIGNED_INT = 5125

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** base64 without Buffer or btoa, so the same code runs in the browser and in Node. */
function base64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0)
    out += ALPHABET[(n >> 18) & 63]! + ALPHABET[(n >> 12) & 63]! + (b === undefined ? '=' : ALPHABET[(n >> 6) & 63]!) + (c === undefined ? '=' : ALPHABET[n & 63]!)
  }
  return out
}

/** `#RRGGBB` as linear RGB (glTF material colours are linear). */
function linear(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16)
  const c = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return [c(((n >> 16) & 255) / 255), c(((n >> 8) & 255) / 255), c((n & 255) / 255)]
}

type Quat = [number, number, number, number]

function mul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ]
}

/** Rotating around x, then y, then z (the order the old flat drawing turned a part). */
function quatOf(x: number, y: number, z: number): Quat {
  const qx: Quat = [Math.sin(x / 2), 0, 0, Math.cos(x / 2)]
  const qy: Quat = [0, Math.sin(y / 2), 0, Math.cos(y / 2)]
  const qz: Quat = [0, 0, Math.sin(z / 2), Math.cos(z / 2)]
  return mul(mul(qz, qy), qx)
}

/** One part's turn at `sec`: its start angles plus its speed. The default is the slow body turn. */
function turnAt(part: MeshPart, sec: number): Quat {
  const t = part.turn ?? [0, 0, 0, 0.14, 0.5, 0]
  return quatOf(t[0]! + sec * t[3]!, t[1]! + sec * t[4]!, t[2]! + sec * t[5]!)
}

const bytesOf = (a: Float32Array | Uint16Array | Uint32Array): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)

/** The GLB (glTF 2.0 binary) of a take. */
function partsToGlb(parts: readonly MeshPart[]): Uint8Array {
  const chunks: Uint8Array[] = []
  let length = 0
  const push = (bytes: Uint8Array): number => {
    const offset = length
    chunks.push(bytes)
    length += bytes.byteLength
    const pad = (4 - (length % 4)) % 4
    if (pad) {
      chunks.push(new Uint8Array(pad))
      length += pad
    }
    return offset
  }

  const bufferViews: { buffer: number; byteOffset: number; byteLength: number; target?: number }[] = []
  const accessors: Record<string, unknown>[] = []
  const addView = (bytes: Uint8Array, target?: number): number => {
    const byteOffset = push(bytes)
    bufferViews.push({ buffer: 0, byteOffset, byteLength: bytes.byteLength, ...(target ? { target } : {}) })
    return bufferViews.length - 1
  }

  const positionAccessor: number[] = []
  const indexAccessor: number[] = []
  for (const part of parts) {
    const position = new Float32Array(part.verts)
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < position.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, position[i + k]!)
        max[k] = Math.max(max[k]!, position[i + k]!)
      }
    }
    const count = position.length / 3
    accessors.push({ bufferView: addView(bytesOf(position), 34962), componentType: FLOAT, count, type: 'VEC3', min, max })
    positionAccessor.push(accessors.length - 1)
    const flat = part.faces.flat()
    const big = flat.some((i) => i > 65535)
    const indices = big ? new Uint32Array(flat) : new Uint16Array(flat)
    accessors.push({ bufferView: addView(bytesOf(indices), 34963), componentType: big ? UNSIGNED_INT : UNSIGNED_SHORT, count: flat.length, type: 'SCALAR' })
    indexAccessor.push(accessors.length - 1)
  }

  const keyCount = Math.round(TURN_SECONDS / TURN_STEP) + 1
  const times = new Float32Array(keyCount)
  for (let i = 0; i < keyCount; i++) times[i] = i * TURN_STEP
  accessors.push({ bufferView: addView(bytesOf(times)), componentType: FLOAT, count: keyCount, type: 'SCALAR', min: [0], max: [TURN_SECONDS] })
  const timeAccessor = accessors.length - 1

  const samplers: { input: number; output: number; interpolation: string }[] = []
  const channels: { sampler: number; target: { node: number; path: string } }[] = []
  parts.forEach((part, node) => {
    const rotations = new Float32Array(keyCount * 4)
    for (let i = 0; i < keyCount; i++) rotations.set(turnAt(part, i * TURN_STEP), i * 4)
    accessors.push({ bufferView: addView(bytesOf(rotations)), componentType: FLOAT, count: keyCount, type: 'VEC4' })
    samplers.push({ input: timeAccessor, output: accessors.length - 1, interpolation: 'LINEAR' })
    channels.push({ sampler: samplers.length - 1, target: { node, path: 'rotation' } })
  })

  const json = {
    asset: { version: '2.0', generator: 'folaris' },
    scene: 0,
    scenes: [{ nodes: parts.map((_, i) => i) }],
    nodes: parts.map((_, i) => ({ mesh: i, name: `part${i}` })),
    meshes: parts.map((_, i) => ({ primitives: [{ attributes: { POSITION: positionAccessor[i] }, indices: indexAccessor[i], material: i }] })),
    materials: parts.map((p) => ({
      pbrMetallicRoughness: { baseColorFactor: [...linear(p.color), 1], metallicFactor: 0, roughnessFactor: 0.9 },
      doubleSided: true,
      name: p.color,
    })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
    ...(channels.length ? { animations: [{ name: TURN_CLIP, samplers, channels }] } : {}),
  }

  const jsonBytes = new TextEncoder().encode(JSON.stringify(json))
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4
  const jsonLength = jsonBytes.byteLength + jsonPad
  const binPad = (4 - (length % 4)) % 4
  const binLength = length + binPad
  const total = 12 + 8 + jsonLength + 8 + binLength
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint32(0, MAGIC, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, total, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, JSON_TYPE, true)
  out.set(jsonBytes, 20)
  out.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonLength)
  let at = 20 + jsonLength
  view.setUint32(at, binLength, true)
  view.setUint32(at + 4, BIN_TYPE, true)
  at += 8
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.byteLength
  }
  return out
}

/** The model art of a take: the GLB as a data URL, playing its baked turn. */
export function partsModel(parts: readonly MeshPart[]): ModelArt {
  const glb = partsToGlb(parts)
  const triangles = parts.reduce((n, p) => n + p.faces.length, 0)
  const animated = triangles > 0
  const weight: ModelWeight = { triangles, texturePixels: 0, estimatedBytes: glb.byteLength }
  return { src: `data:model/gltf-binary;base64,${base64(glb)}`, ...(animated ? { clip: TURN_CLIP, loop: true, clips: [TURN_CLIP] } : {}), weight }
}
