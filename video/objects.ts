import { group, image, model, path } from 'xinema'
import type { Node } from 'xinema'
import { baseTokens } from '../web/src/design/tokens'
import type { Canvas } from '../shared/style'
import type { valuesAt } from '../shared/clips'
import { objectOf } from '../shared/objects'
import { boundsOfPath } from '../shared/svg-path'
import type { Clip, ClipObject, ObjectKind } from '../shared/types'


const SHADOW = baseTokens['art-shade']

export function drawObject(kind: ObjectKind, clip: Clip, v: ReturnType<typeof valuesAt>, canvas: Canvas, fileBase: string): Node {
  const o = objectOf(kind, clip.object)
  const side = v.w * canvas.width
  const cx = v.x * canvas.width
  const cy = v.y * canvas.height
  const common = v.opacity < 1 ? { opacity: v.opacity } : {}
  if ('paths' in o) {
    const flat = o.paths.map((p) =>
      path(p.d, {
        x: cx - side / 2,
        y: cy - side / 2,
        width: side,
        height: side,
        viewBox: [100, 100],
        fill: p.fill,
        shadow: { y: side * 0.04, blur: side * 0.08, color: SHADOW },
        ...common,
      }),
    )
    return flat.length === 1 ? flat[0]! : group(flat)
  }
  if ('raster' in o) {
    return image(`${fileBase.replace(/\/+$/, '')}/${o.raster.file}`, {
      fit: 'contain',
      alt: clip.title ?? o.prompt ?? '2D \u30aa\u30d6\u30b8\u30a7\u30af\u30c8',
      x: cx - side / 2,
      y: cy - side / 2,
      width: side,
      height: side,
      ...common,
    })
  }
  const m = o.model
  return model(modelSrc(m.src, fileBase), {
    x: cx - side / 2,
    y: cy - side / 2,
    width: side,
    height: side,
    ...(m.clip ? { clip: m.clip } : {}),
    ...(m.loop ? { loop: true } : {}),
    ...(m.camera ? { camera: m.camera } : {}),
    ...(m.light ? { light: m.light } : {}),
    ...(m.color ? { color: m.color } : {}),
    alt: clip.title ?? o.prompt ?? '3D \u30aa\u30d6\u30b8\u30a7\u30af\u30c8',
    ...common,
  })
}

/**
 * A model's source as the renderer reads it: a built-in shape, a data URL or an http(s) URL stays as it is;
 * a project file (`assets/…`・`objects/…`) gets the project's base in front.
 */
function modelSrc(src: string, fileBase: string): string {
  if (src.startsWith('builtin:') || src.startsWith('data:') || /^https?:\/\//.test(src)) return src
  return `${fileBase.replace(/\/+$/, '')}/${src.replace(/^\/+/, '')}`
}

export function fixed1(x: number): string {
  const t = x * 10
  const r = Math.round(t)
  if (!(Math.abs(t) < 1e9 && Math.abs(t - r) < 0.49)) return x.toFixed(1)
  const m = r < 0 ? -r : r
  return (x < 0 ? '-' : '') + Math.floor(m / 10) + '.' + (m % 10)
}

interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}

export interface ObjectBox extends Bounds {
  grab: { d: string; view: string }
}


const viewOf = (b: Bounds): string => [b.left + 0.5, b.top + 0.5, b.right - b.left, b.bottom - b.top].map((v) => (v * 100).toFixed(2)).join(' ')

const boxes = new WeakMap<ClipObject, ObjectBox>()

export function objectBox(object: ClipObject): ObjectBox {
  const known = boxes.get(object)
  if (known) return known
  let box: ObjectBox
  if ('paths' in object) {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const p of object.paths) {
      const b = boundsOfPath(p.d)
      if (!b) continue
      minX = Math.min(minX, b.minX)
      minY = Math.min(minY, b.minY)
      maxX = Math.max(maxX, b.maxX)
      maxY = Math.max(maxY, b.maxY)
    }
    const bounds = Number.isFinite(minX) ? { left: minX / 100 - 0.5, top: minY / 100 - 0.5, right: maxX / 100 - 0.5, bottom: maxY / 100 - 0.5 } : { left: -0.5, top: -0.5, right: 0.5, bottom: 0.5 }
    box = { ...bounds, grab: { d: object.paths.map((p) => p.d).join(' '), view: viewOf(bounds) } }
  } else if ('raster' in object) {
    const square = { left: -0.5, top: -0.5, right: 0.5, bottom: 0.5 }
    box = { ...square, grab: { d: 'M0 0H100V100H0Z', view: '0 0 100 100' } }
  } else {
    const square = { left: -0.5, top: -0.5, right: 0.5, bottom: 0.5 }
    box = { ...square, grab: { d: 'M0 0H100V100H0Z', view: '0 0 100 100' } }
  }
  boxes.set(object, box)
  return box
}
