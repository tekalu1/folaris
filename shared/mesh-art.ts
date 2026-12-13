import type { MeshPart } from './types'


type Vec = readonly [number, number, number]

export const MESH_LIMITS = { parts: 6, verts: 1500, faces: 2500 } as const
export const MESH_RADIUS = 1.3 
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: Vec): Vec => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

function faceNormal(world: readonly Vec[]): Vec {
  return norm(world.length === 4 ? cross(sub(world[2]!, world[0]!), sub(world[3]!, world[1]!)) : cross(sub(world[1]!, world[0]!), sub(world[2]!, world[0]!)))
}

const HEX = /^#[0-9a-fA-F]{6}$/

const round = (v: number, digits: number): number => {
  const k = 10 ** digits
  return Math.round(v * k) / k || 0
}

function outward(face: readonly number[], verts: readonly Vec[], inside: Vec): number[] {
  const world = face.map((i) => verts[i]!)
  const centre = world.reduce<Vec>((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0])
  const c: Vec = [centre[0] / world.length, centre[1] / world.length, centre[2] / world.length]
  return dot(faceNormal(world), sub(c, inside)) < 0 ? [...face].reverse() : [...face]
}

function area2(world: readonly Vec[]): number {
  let sum = 0
  for (let i = 1; i + 1 < world.length; i++) {
    const n = cross(sub(world[i]!, world[0]!), sub(world[i + 1]!, world[0]!))
    sum += Math.hypot(n[0], n[1], n[2])
  }
  return sum
}

interface RawPart {
  color: unknown
  verts: unknown
  faces: unknown
}

function vecOf(raw: unknown): Vec | null {
  if (!Array.isArray(raw) || raw.length !== 3) return null
  const [x, y, z] = raw as unknown[]
  return typeof x === 'number' && typeof y === 'number' && typeof z === 'number' && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? [x, y, z] : null
}

export function fitMesh(raw: unknown): MeshPart[] | null {
  const list = (raw as { parts?: unknown } | null)?.parts
  if (!Array.isArray(list) || list.length === 0 || list.length > MESH_LIMITS.parts) return null
  const built: { color: string; verts: Vec[]; faces: number[][] }[] = []
  let vertCount = 0
  let faceCount = 0
  for (const p of list as RawPart[]) {
    if (!p || typeof p !== 'object' || typeof p.color !== 'string' || !HEX.test(p.color) || !Array.isArray(p.verts) || !Array.isArray(p.faces)) return null
    const verts: Vec[] = []
    for (const v of p.verts) {
      const vec = vecOf(v)
      if (!vec) return null
      verts.push(vec)
    }
    vertCount += verts.length
    const faces: number[][] = []
    for (const f of p.faces as unknown[]) {
      if (!Array.isArray(f) || f.length < 3 || f.length > 12) return null
      if (!f.every((i) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < verts.length)) return null
      const idx = f as number[]
      if (new Set(idx).size !== idx.length) continue
      const pieces = idx.length <= 4 ? [idx] : idx.slice(2).map((_, k) => [idx[0]!, idx[k + 1]!, idx[k + 2]!])
      for (const piece of pieces) if (area2(piece.map((i) => verts[i]!)) > 1e-9) faces.push(piece)
    }
    faceCount += faces.length
    if (vertCount > MESH_LIMITS.verts || faceCount > MESH_LIMITS.faces) return null
    if (faces.length > 0) built.push({ color: p.color.toUpperCase(), verts, faces })
  }
  if (faceCount < 4) return null
  let min: [number, number, number] = [Infinity, Infinity, Infinity]
  let max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (const part of built)
    for (const face of part.faces)
      for (const i of face)
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k]!, part.verts[i]![k]!)
          max[k] = Math.max(max[k]!, part.verts[i]![k]!)
        }
  const mid: Vec = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]
  let far = 0
  for (const part of built) for (const face of part.faces) for (const i of face) far = Math.max(far, Math.hypot(...(sub(part.verts[i]!, mid) as [number, number, number])))
  if (!(far > 1e-9)) return null
  const k = MESH_RADIUS / far
  const parts: MeshPart[] = []
  for (const part of built) {
    const used = [...new Set(part.faces.flat())].sort((a, b) => a - b)
    const at = new Map(used.map((v, n) => [v, n]))
    const verts: Vec[] = used.map((i) => {
      const v = sub(part.verts[i]!, mid)
      return [round(v[0] * k, 4), round(v[1] * k, 4), round(v[2] * k, 4)]
    })
    const centre = verts.reduce<Vec>((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0])
    const inside: Vec = [centre[0] / verts.length, centre[1] / verts.length, centre[2] / verts.length]
    const faces = part.faces.map((f) => outward(f.map((i) => at.get(i)!), verts, inside))
    parts.push({ color: part.color, verts: verts.flat(), faces })
  }
  return parts
}

export function readMeshParts(raw: unknown): MeshPart[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MESH_LIMITS.parts) return null
  const out: MeshPart[] = []
  let vertCount = 0
  let faceCount = 0
  for (const p of raw as Record<string, unknown>[]) {
    if (!p || typeof p !== 'object' || typeof p.color !== 'string' || !HEX.test(p.color)) return null
    const verts = p.verts
    if (!Array.isArray(verts) || verts.length === 0 || verts.length % 3 !== 0 || !verts.every((v) => typeof v === 'number' && Number.isFinite(v))) return null
    const n = verts.length / 3
    vertCount += n
    const faces = p.faces
    if (!Array.isArray(faces) || faces.length === 0) return null
    faceCount += faces.length
    if (vertCount > MESH_LIMITS.verts || faceCount > MESH_LIMITS.faces) return null
    for (const f of faces) if (!Array.isArray(f) || (f.length !== 3 && f.length !== 4) || !f.every((i) => Number.isInteger(i) && i >= 0 && i < n)) return null
    const part: MeshPart = { color: p.color.toUpperCase(), verts: verts as number[], faces: faces as number[][] }
    const turn = p.turn
    if (Array.isArray(turn) && turn.length === 6 && turn.every((v) => typeof v === 'number' && Number.isFinite(v))) part.turn = turn as number[]

    out.push(part)
  }
  return out
}
