import { animate, frame, motionValue, useReducedMotionConfig } from 'motion/react'
import { createContext, useCallback, useContext, useEffect, useRef, type PointerEvent, type ReactNode, type RefCallback } from 'react'
import { springOf } from './values'


const PEAK = 0.44
const RADIUS = 0.5
const MAX_SCALE = 2

const VERTEX = 'attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}'
const FRAGMENT = `precision mediump float;varying vec2 v;uniform sampler2D t;uniform vec2 m;uniform float s,rad,asp;
void main(){vec2 d=v-m;d.x*=asp;float dist=length(d)/rad;float k=s/(1.+pow(dist,4.));vec2 nd=d*(1.-k);nd.x/=asp;
vec2 uv=clamp(m+nd,0.,1.);vec4 col=texture2D(t,uv);col.rgb*=1.+k*.12;gl_FragColor=col;}`

interface Lens {
  attach(host: HTMLElement, x: number, y: number): boolean
  point(x: number, y: number): void
  release(): void
  stop(): void
  readonly host: HTMLElement | null
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null
}

function program(gl: WebGLRenderingContext): WebGLProgram | null {
  const vs = compile(gl, gl.VERTEX_SHADER, VERTEX)
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT)
  const prog = gl.createProgram()
  if (!vs || !fs || !prog) return null
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  return gl.getProgramParameter(prog, gl.LINK_STATUS) ? prog : null
}

interface Shadow {
  color: string
  x: number
  y: number
  blur: number
}

function shadowOf(value: string): Shadow | null {
  let found: Shadow | null = null
  for (const part of value.split(/,(?![^(]*\))/)) {
    if (/\binset\b/.test(part)) continue
    const m = /^\s*([a-z]+\([^)]*\)|#[0-9a-f]+|[a-z]+)\s+(-?[\d.]+)px\s+(-?[\d.]+)px(?:\s+([\d.]+)px)?/i.exec(part)
    if (!m) continue
    const [x, y, blur] = [Number(m[2]), Number(m[3]), Number(m[4] ?? 0)]
    if (x || y || blur) found = { color: m[1], x, y, blur }
  }
  return found
}

function outline(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  if (r > 0 && typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r)
  else ctx.rect(x, y, w, h)
}

function copyPictures(ctx: CanvasRenderingContext2D, host: HTMLElement, scale: number): boolean {
  const box = host.getBoundingClientRect()
  const pictures = [...host.querySelectorAll('img')]
  if (!pictures.length || pictures.some((img) => !img.complete || !img.naturalWidth)) return false
  const ground = getComputedStyle(host).backgroundColor
  ctx.fillStyle = ground
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  for (const img of pictures) {
    const style = getComputedStyle(img)
    if (style.filter !== 'none' && !('filter' in ctx)) return false
    const rect = img.getBoundingClientRect()
    const zoom = img.offsetWidth ? rect.width / img.offsetWidth : 1
    const k = scale * zoom
    const [x, y, w, h] = [(rect.left - box.left) * scale, (rect.top - box.top) * scale, rect.width * scale, rect.height * scale]
    const [nw, nh] = [img.naturalWidth, img.naturalHeight]
    const sw = nw / nh > w / h ? (nh * w) / h : nw
    const sh = nw / nh > w / h ? nh : (nw * h) / w
    const radius = (Number.parseFloat(style.borderTopLeftRadius) || 0) * k
    const shadow = shadowOf(style.boxShadow)
    if (shadow) {
      ctx.save()
      ctx.shadowColor = shadow.color
      ctx.shadowOffsetX = shadow.x * k
      ctx.shadowOffsetY = shadow.y * k
      ctx.shadowBlur = shadow.blur * k
      ctx.fillStyle = ground
      outline(ctx, x, y, w, h, radius)
      ctx.fill()
      ctx.restore()
    }
    ctx.save()
    outline(ctx, x, y, w, h, radius)
    ctx.clip()
    if (style.filter !== 'none') ctx.filter = style.filter.replace(/(-?\d*\.?\d+)px/g, (_, n: string) => `${Number(n) * k}px`)
    ctx.drawImage(img, (nw - sw) / 2, (nh - sh) / 2, sw, sh, x, y, w, h)
    ctx.restore()
  }
  return true
}

function makeLens(): Lens | null {
  const canvas = document.createElement('canvas')
  canvas.className = 'pointer-events-none absolute inset-0 z-1 size-full'
  canvas.setAttribute('aria-hidden', 'true')
  canvas.hidden = true
  let gl: WebGLRenderingContext | null = null
  try {
    gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: false })
  } catch {
    gl = null
  }
  if (!gl) return null
  const prog = program(gl)
  const copy = document.createElement('canvas').getContext('2d')
  if (!prog || !copy) return null
  const g = gl
  g.useProgram(prog)
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer())
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW)
  const at = g.getAttribLocation(prog, 'p')
  g.enableVertexAttribArray(at)
  g.vertexAttribPointer(at, 2, g.FLOAT, false, 0, 0)
  g.bindTexture(g.TEXTURE_2D, g.createTexture())
  for (const key of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, key, g.CLAMP_TO_EDGE)
  for (const key of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, key, g.LINEAR)
  g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true)
  const u = { m: g.getUniformLocation(prog, 'm'), s: g.getUniformLocation(prog, 's'), rad: g.getUniformLocation(prog, 'rad'), asp: g.getUniformLocation(prog, 'asp') }

  const strength = motionValue(0)
  const cx = motionValue(0.5)
  const cy = motionValue(0.5)
  let host: HTMLElement | null = null
  let flat = true
  let turn = 0

  const draw = () => {
    g.viewport(0, 0, canvas.width, canvas.height)
    g.uniform2f(u.m, cx.get(), cy.get())
    g.uniform1f(u.s, strength.get())
    g.uniform1f(u.rad, RADIUS)
    g.uniform1f(u.asp, canvas.width / canvas.height)
    g.drawArrays(g.TRIANGLE_STRIP, 0, 4)
  }
  const redraw = () => frame.render(draw)
  strength.on('change', redraw)
  cx.on('change', redraw)
  cy.on('change', redraw)

  function texture(next: HTMLElement): boolean {
    const box = next.getBoundingClientRect()
    const scale = Math.min(window.devicePixelRatio || 1, MAX_SCALE)
    const [w, h] = [Math.round(box.width * scale), Math.round(box.height * scale)]
    if (!w || !h) return false
    copy!.canvas.width = w
    copy!.canvas.height = h
    if (!copyPictures(copy!, next, scale)) return false
    try {
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, copy!.canvas)
    } catch {
      return false
    }
    canvas.width = w
    canvas.height = h
    return true
  }

  return {
    get host() {
      return host
    },
    attach(next, x, y) {
      turn += 1
      if (next !== host || flat) {
        if (!texture(next)) return false
        if (canvas.parentElement !== next) next.append(canvas)
        host = next
        strength.jump(0)
        cx.jump(clamp01(x))
        cy.jump(1 - clamp01(y))
        draw()
      }
      flat = false
      canvas.hidden = false
      animate(strength, PEAK, springOf('pop'))
      return true
    },
    point(x, y) {
      animate(cx, clamp01(x), springOf('move'))
      animate(cy, 1 - clamp01(y), springOf('move'))
    },
    release() {
      const mine = turn
      void animate(strength, 0, springOf('pop')).then(() => {
        if (mine !== turn) return
        flat = true
        canvas.hidden = true
      })
    },
    stop() {
      turn += 1
      strength.jump(0)
      flat = true
      canvas.hidden = true
    },
  }
}

let shared: Lens | null | undefined

function lens(): Lens | null {
  if (shared === undefined) shared = makeLens()
  return shared
}

const HostContext = createContext<RefCallback<HTMLElement> | undefined>(undefined)

export function useBulgeHost(): RefCallback<HTMLElement> | undefined {
  return useContext(HostContext)
}

export function BulgeArea({ className, children }: { className?: string; children: ReactNode }) {
  const reduced = Boolean(useReducedMotionConfig())
  const host = useRef<HTMLElement | null>(null)
  const register = useCallback((el: HTMLElement | null) => {
    if (!el && host.current && shared?.host === host.current) shared.stop()
    host.current = el
  }, [])
  const mine = () => Boolean(host.current && shared && shared.host === host.current)
  const at = (e: PointerEvent<HTMLElement>, el: HTMLElement): [number, number] => {
    const r = el.getBoundingClientRect()
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
  }

  function enter(e: PointerEvent<HTMLDivElement>) {
    const el = host.current
    if (reduced || e.pointerType === 'touch' || !el) return
    lens()?.attach(el, ...at(e, el))
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (reduced || !mine() || !host.current) return
    shared?.point(...at(e, host.current))
  }
  function leave() {
    if (mine()) shared?.release()
  }

  useEffect(() => {
    if (reduced && host.current && shared?.host === host.current) shared.stop()
  }, [reduced])

  return (
    <div className={className} onPointerEnter={enter} onPointerMove={move} onPointerLeave={leave}>
      <HostContext.Provider value={register}>{children}</HostContext.Provider>
    </div>
  )
}
