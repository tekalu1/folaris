
export type Seg =
  | readonly ['M', number, number]
  | readonly ['L', number, number]
  | readonly ['C', number, number, number, number, number, number]
  | readonly ['Q', number, number, number, number]
  | readonly ['A', number, number, number, 0 | 1, 0 | 1, number, number]
  | readonly ['Z']

export const MAX_SEGS = 400

const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 }
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/

function numbers(text: string, count: number, at: { i: number }, flags: boolean[]): number[] | null {
  const out: number[] = []
  for (let k = 0; k < count; k++) {
    while (at.i < text.length && /[\s,]/.test(text[at.i]!)) at.i++
    if (flags[k]) {
      const c = text[at.i]
      if (c !== '0' && c !== '1') return null
      out.push(Number(c))
      at.i++
      continue
    }
    const m = NUMBER.exec(text.slice(at.i))
    if (!m) return null
    out.push(Number(m[0]))
    at.i += m[0].length
  }
  return out.every(Number.isFinite) ? out : null
}

export function parsePath(d: string): Seg[] | null {
  if (typeof d !== 'string' || d.length === 0 || d.length > 12_000) return null
  const segs: Seg[] = []
  const at = { i: 0 }
  let cx = 0
  let cy = 0
  let sx = 0
  let sy = 0
  let lastC: [number, number] | null = null
  let lastQ: [number, number] | null = null
  let cmd = ''
  let first = true
  const skip = () => {
    while (at.i < d.length && /[\s,]/.test(d[at.i]!)) at.i++
  }
  for (;;) {
    skip()
    if (at.i >= d.length) break
    const ch = d[at.i]!
    if (/[A-Za-z]/.test(ch)) {
      if (!(ch.toLowerCase() in ARGS)) return null
      cmd = ch
      at.i++
    } else if (!cmd || cmd === 'z' || cmd === 'Z') return null
    if (first && cmd !== 'M' && cmd !== 'm') return null
    first = false
    const rel = cmd === cmd.toLowerCase()
    const lower = cmd.toLowerCase()
    if (lower === 'z') {
      segs.push(['Z'])
      cx = sx
      cy = sy
      lastC = lastQ = null
      continue
    }
    const nums = numbers(d, ARGS[lower]!, at, lower === 'a' ? [false, false, false, true, true, false, false] : [])
    if (!nums) return null
    const ox = rel ? cx : 0
    const oy = rel ? cy : 0
    switch (lower) {
      case 'm':
        cx = nums[0]! + ox
        cy = nums[1]! + oy
        sx = cx
        sy = cy
        segs.push(['M', cx, cy])
        cmd = rel ? 'l' : 'L'
        lastC = lastQ = null
        break
      case 'l':
        cx = nums[0]! + ox
        cy = nums[1]! + oy
        segs.push(['L', cx, cy])
        lastC = lastQ = null
        break
      case 'h':
        cx = nums[0]! + ox
        segs.push(['L', cx, cy])
        lastC = lastQ = null
        break
      case 'v':
        cy = nums[0]! + oy
        segs.push(['L', cx, cy])
        lastC = lastQ = null
        break
      case 'c': {
        const [x1, y1, x2, y2, x, y] = [nums[0]! + ox, nums[1]! + oy, nums[2]! + ox, nums[3]! + oy, nums[4]! + ox, nums[5]! + oy]
        segs.push(['C', x1, y1, x2, y2, x, y])
        lastC = [x2, y2]
        lastQ = null
        cx = x
        cy = y
        break
      }
      case 's': {
        const x1 = lastC ? 2 * cx - lastC[0] : cx
        const y1 = lastC ? 2 * cy - lastC[1] : cy
        const [x2, y2, x, y] = [nums[0]! + ox, nums[1]! + oy, nums[2]! + ox, nums[3]! + oy]
        segs.push(['C', x1, y1, x2, y2, x, y])
        lastC = [x2, y2]
        lastQ = null
        cx = x
        cy = y
        break
      }
      case 'q': {
        const [x1, y1, x, y] = [nums[0]! + ox, nums[1]! + oy, nums[2]! + ox, nums[3]! + oy]
        segs.push(['Q', x1, y1, x, y])
        lastQ = [x1, y1]
        lastC = null
        cx = x
        cy = y
        break
      }
      case 't': {
        const x1: number = lastQ ? 2 * cx - lastQ[0] : cx
        const y1: number = lastQ ? 2 * cy - lastQ[1] : cy
        const [x, y] = [nums[0]! + ox, nums[1]! + oy]
        segs.push(['Q', x1, y1, x, y])
        lastQ = [x1, y1]
        lastC = null
        cx = x
        cy = y
        break
      }
      case 'a': {
        const x = nums[5]! + ox
        const y = nums[6]! + oy
        segs.push(['A', Math.abs(nums[0]!), Math.abs(nums[1]!), nums[2]!, nums[3] as 0 | 1, nums[4] as 0 | 1, x, y])
        lastC = lastQ = null
        cx = x
        cy = y
        break
      }
    }
    if (segs.length > MAX_SEGS) return null
  }
  return segs.some((s) => s[0] !== 'M' && s[0] !== 'Z') ? segs : null
}

function arcCentre(x0: number, y0: number, rx: number, ry: number, rotDeg: number, large: 0 | 1, sweep: 0 | 1, x: number, y: number) {
  if (rx === 0 || ry === 0) return null
  const phi = (rotDeg * Math.PI) / 180
  const c = Math.cos(phi)
  const s = Math.sin(phi)
  const dx = (x0 - x) / 2
  const dy = (y0 - y) / 2
  const x1 = c * dx + s * dy
  const y1 = -s * dx + c * dy
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
  if (lambda > 1) {
    const k = Math.sqrt(lambda)
    rx *= k
    ry *= k
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1
  const f = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den))
  const cxp = (f * rx * y1) / ry
  const cyp = (-f * ry * x1) / rx
  const cx = c * cxp - s * cyp + (x0 + x) / 2
  const cy = s * cxp + c * cyp + (y0 + y) / 2
  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
    return a
  }
  const t1 = angle(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry)
  let dt = angle((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry)
  if (!sweep && dt > 0) dt -= Math.PI * 2
  else if (sweep && dt < 0) dt += Math.PI * 2
  return { cx, cy, rx, ry, c, s, t1, dt }
}

export interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

function boundsOfSegs(segs: readonly Seg[]): Box | null {
  let b: Box | null = null
  const take = (x: number, y: number) => {
    if (!b) b = { minX: x, minY: y, maxX: x, maxY: y }
    else {
      b.minX = Math.min(b.minX, x)
      b.maxX = Math.max(b.maxX, x)
      b.minY = Math.min(b.minY, y)
      b.maxY = Math.max(b.maxY, y)
    }
  }
  let cx = 0
  let cy = 0
  let sx = 0
  let sy = 0
  for (const s of segs) {
    switch (s[0]) {
      case 'M':
        cx = sx = s[1]
        cy = sy = s[2]
        take(cx, cy)
        break
      case 'L':
        cx = s[1]
        cy = s[2]
        take(cx, cy)
        break
      case 'C': {
        for (let k = 1; k <= 32; k++) {
          const t = k / 32
          const u = 1 - t
          take(u * u * u * cx + 3 * u * u * t * s[1] + 3 * u * t * t * s[3] + t * t * t * s[5], u * u * u * cy + 3 * u * u * t * s[2] + 3 * u * t * t * s[4] + t * t * t * s[6])
        }
        cx = s[5]
        cy = s[6]
        break
      }
      case 'Q': {
        for (let k = 1; k <= 24; k++) {
          const t = k / 24
          const u = 1 - t
          take(u * u * cx + 2 * u * t * s[1] + t * t * s[3], u * u * cy + 2 * u * t * s[2] + t * t * s[4])
        }
        cx = s[3]
        cy = s[4]
        break
      }
      case 'A': {
        const a = arcCentre(cx, cy, s[1], s[2], s[3], s[4], s[5], s[6], s[7])
        if (a) {
          for (let k = 1; k <= 64; k++) {
            const t = a.t1 + (a.dt * k) / 64
            const ex = a.rx * Math.cos(t)
            const ey = a.ry * Math.sin(t)
            take(a.c * ex - a.s * ey + a.cx, a.s * ex + a.c * ey + a.cy)
          }
        }
        cx = s[6]
        cy = s[7]
        take(cx, cy)
        break
      }
      case 'Z':
        cx = sx
        cy = sy
        break
    }
  }
  return b
}

export function boundsOfPath(d: string): Box | null {
  const segs = parsePath(d)
  return segs ? boundsOfSegs(segs) : null
}

const num = (v: number): string => String(Math.round(v * 100) / 100 || 0)

function emit(segs: readonly Seg[], k: number, tx: number, ty: number): string {
  const X = (v: number) => num(v * k + tx)
  const Y = (v: number) => num(v * k + ty)
  let d = ''
  for (const s of segs) {
    switch (s[0]) {
      case 'M':
        d += `M${X(s[1])} ${Y(s[2])}`
        break
      case 'L':
        d += `L${X(s[1])} ${Y(s[2])}`
        break
      case 'C':
        d += `C${X(s[1])} ${Y(s[2])} ${X(s[3])} ${Y(s[4])} ${X(s[5])} ${Y(s[6])}`
        break
      case 'Q':
        d += `Q${X(s[1])} ${Y(s[2])} ${X(s[3])} ${Y(s[4])}`
        break
      case 'A':
        d += `A${num(s[1] * k)} ${num(s[2] * k)} ${num(s[3])} ${s[4]} ${s[5]} ${X(s[6])} ${Y(s[7])}`
        break
      case 'Z':
        d += 'Z'
        break
    }
  }
  return d
}

export const FIT_SIZE = 84

export function fitPaths(ds: readonly string[]): string[] | null {
  const all: Seg[][] = []
  for (const d of ds) {
    const segs = parsePath(d)
    if (!segs) return null
    all.push(segs)
  }
  let box: Box | null = null
  for (const segs of all) {
    const b = boundsOfSegs(segs)
    if (!b) return null
    box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b
  }
  if (!box) return null
  const w = box.maxX - box.minX
  const h = box.maxY - box.minY
  const longest = Math.max(w, h)
  if (!(longest > 1e-6) || Math.min(w, h) < longest * 0.01) return null
  const k = FIT_SIZE / longest
  const tx = 50 - ((box.minX + box.maxX) / 2) * k
  const ty = 50 - ((box.minY + box.maxY) / 2) * k
  return all.map((segs) => emit(segs, k, tx, ty))
}
