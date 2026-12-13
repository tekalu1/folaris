import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { Hono } from 'hono'
import sharp from 'sharp'
import { attachmentPath, readAttachment } from '../attachments/store'
import { AppError, notFound } from '../lib/errors'
import { FONTS_DIR, projectFile } from '../lib/paths'
import { projectOfRenderToken } from '../render/token'

export const fileRoutes = new Hono()

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.json': 'application/json',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
}

function contentTypeOf(file: string): string {
  return CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
}

export type ServeOptions = {
  /** Request headers: lets a browser that already holds the file get a 304 instead of the bytes. */
  request?: Headers
  /** The file name never changes its content (a built `/assets/<hash>.js`, the bundled font). */
  immutable?: boolean
  /** The same, for a file only this signed-in browser may keep (a project's media). */
  privateImmutable?: boolean
}

function validators(stat: { size: number; mtimeMs: number }) {
  return { etag: `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`, lastModified: new Date(stat.mtimeMs).toUTCString() }
}

function notModified(request: Headers | undefined, v: { etag: string; lastModified: string }, mtimeMs: number): boolean {
  if (!request) return false
  const none = request.get('if-none-match')
  if (none) return none.split(',').some((t) => t.trim() === v.etag || t.trim() === '*')
  const since = request.get('if-modified-since')
  return !!since && Number.isFinite(Date.parse(since)) && Math.floor(mtimeMs / 1000) * 1000 <= Date.parse(since)
}

/** Serves a file with Range support, always inline. */
export async function serveFile(abs: string, rangeHeader: string | undefined, opts: ServeOptions = {}): Promise<Response> {
  let stat
  try {
    stat = await fs.stat(abs)
  } catch {
    throw notFound('This file')
  }
  if (!stat.isFile()) throw notFound('This file')

  const type = contentTypeOf(abs)
  const v = validators(stat)
  const headers: Record<string, string> = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Content-Disposition': `inline; filename="${encodeURIComponent(path.basename(abs))}"`,
    // `no-cache` = keep a copy, ask before using it (a 304 costs no body).
    'Cache-Control': opts.privateImmutable
      ? 'private, max-age=31536000, immutable'
      : opts.immutable
        ? 'public, max-age=31536000, immutable'
        : 'private, no-cache',
    ETag: v.etag,
    'Last-Modified': v.lastModified,
  }
  if (!rangeHeader && notModified(opts.request, v, stat.mtimeMs)) return new Response(null, { status: 304, headers })

  const match = rangeHeader?.match(/^bytes=(\d*)-(\d*)$/)
  if (match) {
    const size = stat.size
    let start = match[1] === '' ? size - Number(match[2]) : Number(match[1])
    let end = match[1] === '' || match[2] === '' ? size - 1 : Number(match[2])
    start = Math.max(0, Math.min(start, size === 0 ? 0 : size - 1))
    end = Math.max(start, Math.min(end, size - 1))
    const stream = Readable.toWeb(
      createReadStream(abs, { start, end }),
    ) as unknown as ReadableStream
    return new Response(stream, {
      status: 206,
      headers: {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': String(end - start + 1),
      },
    })
  }

  const stream = Readable.toWeb(createReadStream(abs)) as unknown as ReadableStream
  return new Response(stream, {
    status: 200,
    headers: { ...headers, 'Content-Length': String(stat.size) },
  })
}

/**
 * What a project serves, and nothing else it happens to hold.
 *
 * A project directory also contains the chat transcripts, the tool log and
 * every old version of every artifact; the screens never ask for those by
 * file, so the file route does not hand them out. The extension list is the
 * other half: the files arrive from image generators and from the Web, and
 * this origin carries the session cookie — an `.html` or `.svg` served inline
 * from here would run as the signed-in user.
 */
const MEDIA_DIRS = ['assets', 'audio', 'music', 'uploads'] as const
const MEDIA_TYPES = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.wav', '.mp3', '.m4a', '.mp4', '.webm', '.glb', '.gltf'])

/**
 * Whether a project file's name stands for one unchanging content.
 *
 * Every writer under `assets/`, `audio/` and `music/` puts a fresh random id
 * (a UUID, random bytes, or a hash of the inputs) in the name and never writes
 * that name again; a new picture, voice or song is a new file
 * (`server/tools/images.ts`, `server/tools/audio.ts`, `server/tools/music.ts`,
 * `server/ops/media.ts`, `server/ops/objects.ts`, `server/video/jobs.ts`).
 * `uploads/` is filled in parts while an upload runs, `out/` is always
 * `out/video.mp4` and replaced by every export, and `audio/sample-<hash>.wav`
 * is named by its inputs (kept and reused, but the name does not promise the
 * bytes), so those keep asking the browser to revalidate.
 */
export function isImmutableMedia(rel: string): boolean {
  const p = rel.replace(/\\/g, '/')
  if (/^(?:uploads|out)\//.test(p)) return false
  if (/^audio\/sample-/.test(p)) return false
  return /^(?:assets|audio|music)\//.test(p)
}

function mediaFile(projectId: string, prefix: string, requestPath: string, dirs: readonly string[]): string {
  const raw = requestPath.startsWith(prefix) ? requestPath.slice(prefix.length) : ''
  let rel: string
  try {
    rel = decodeURIComponent(raw)
  } catch {
    throw new AppError('bad_path', 'Invalid file path.', 400)
  }
  if (!rel) throw notFound('This file')
  let abs: string
  try {
    abs = projectFile(projectId, rel)
  } catch {
    throw new AppError('bad_path', 'Invalid file path.', 400)
  }
  const [top] = path.relative(projectFile(projectId, '.'), abs).split(path.sep)
  if (!dirs.includes(top) || !MEDIA_TYPES.has(path.extname(abs).toLowerCase())) throw notFound('This file')
  return abs
}

/**
 * A small copy of a picture for the list screens (`?w=144`, a 72px-wide card) and for the
 * preview (`?w=` up to the canvas width): the full 1152x2048 JPEG is ~430 KB. Cut once,
 * kept in memory (bounded), validated by ETag.
 */
const THUMB_MAX_BYTES = 48 * 1024 * 1024
const thumbs = new Map<string, Buffer>()
let thumbBytes = 0

async function serveThumb(abs: string, width: number, request: Headers, opts: { picture?: boolean; privateImmutable?: boolean } = {}): Promise<Response | null> {
  const picture = opts.picture ?? /\.(jpe?g|png|webp)$/i.test(abs)
  if (!picture) return null
  let stat
  try {
    stat = await fs.stat(abs)
  } catch {
    throw notFound('This file')
  }
  if (!stat.isFile()) throw notFound('This file')
  // 1080 is the widest a portrait scene is drawn (16:9 is 1920 wide, but its
  // pictures are asked for through the same route; the caller's `?w=` is what
  // decides, and this only stops a silly number from filling the memory).
  const w = Math.max(32, Math.min(1920, Math.round(width)))
  const v = validators(stat)
  const etag = v.etag.replace(/"$/, `-w${w}"`)
  const headers: Record<string, string> = {
    'Content-Type': 'image/webp',
    'Cache-Control': opts.privateImmutable ? 'private, max-age=31536000, immutable' : 'private, no-cache',
    ETag: etag,
    'Last-Modified': v.lastModified,
    'X-Content-Type-Options': 'nosniff',
  }
  if (notModified(request, { ...v, etag }, stat.mtimeMs)) return new Response(null, { status: 304, headers })
  const key = `${abs}|${etag}`
  let body = thumbs.get(key)
  if (body) {
    thumbs.delete(key)
    thumbs.set(key, body) // most recently used last
  } else {
    try {
      body = await sharp(abs).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 70 }).toBuffer()
    } catch {
      return null // not decodable as a picture: serve it as it is
    }
    thumbs.set(key, body)
    thumbBytes += body.length
    for (const [k, b] of thumbs) {
      if (thumbBytes <= THUMB_MAX_BYTES) break
      thumbs.delete(k)
      thumbBytes -= b.length
    }
  }
  return new Response(new Uint8Array(body), { status: 200, headers: { ...headers, 'Content-Length': String(body.length) } })
}

/**
 * An attachment, always as a download (`attachments/<id>`).
 *
 * Attachments are any kind of file a person picked — an `.html` or an `.svg`
 * among them — and this origin carries the session cookie. So the bytes go out
 * as `application/octet-stream` with `Content-Disposition: attachment`, never
 * sniffed, and inside a sandbox with nothing allowed should a browser open the
 * response anyway. The stored name only ever reaches the download's file name.
 * The one thing shown in the page is a small WebP cut from a raster picture
 * (`?w=`), which sharp decodes and re-encodes, so no script survives it.
 */
const ATTACHMENT_PATH = /^attachments\/([\da-f-]{36})$/
const RASTER_NAME = /\.(?:jpe?g|png|gif|webp|heic|heif|avif|bmp|tiff?)$/i

function downloadName(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

async function serveAttachmentFile(projectId: string, attachmentId: string, width: number, range: string | undefined, request: Headers): Promise<Response> {
  const meta = await readAttachment(projectId, attachmentId)
  if (!meta) throw notFound('This file')
  const abs = attachmentPath(projectId, attachmentId)
  if (Number.isFinite(width) && width > 0 && meta.kind === 'image' && RASTER_NAME.test(meta.name)) {
    const thumb = await serveThumb(abs, width, request, { picture: true })
    if (thumb) return thumb
  }
  const res = await serveFile(abs, range, { request })
  res.headers.set('Content-Type', 'application/octet-stream')
  res.headers.set('Content-Disposition', downloadName(meta.name))
  res.headers.set('X-Content-Type-Options', 'nosniff')
  res.headers.set('Content-Security-Policy', "default-src 'none'; sandbox")
  return res
}

/** The owner's pictures, voices, music, finished video and attachments. Who may ask is decided before this runs. */
fileRoutes.get('/files/:id/*', async (c) => {
  const id = c.req.param('id')
  const attachment = ATTACHMENT_PATH.exec(c.req.path.slice(`/files/${id}/`.length))
  if (attachment) {
    return serveAttachmentFile(id, attachment[1] as string, Number(c.req.query('w')), c.req.header('range'), c.req.raw.headers)
  }
  const abs = mediaFile(id, `/files/${id}/`, c.req.path, [...MEDIA_DIRS, 'out'])
  const immutable = isImmutableMedia(path.relative(projectFile(id, '.'), abs).split(path.sep).join('/'))
  const w = Number(c.req.query('w'))
  if (Number.isFinite(w) && w > 0) {
    const thumb = await serveThumb(abs, w, c.req.raw.headers, { privateImmutable: immutable })
    if (thumb) return thumb
  }
  const res = await serveFile(abs, c.req.header('range'), { request: c.req.raw.headers, privateImmutable: immutable })
  res.headers.set('X-Content-Type-Options', 'nosniff')
  return res
})

/**
 * The same files, for the renderer's browser: no cookie, a token instead.
 *
 * The token is made for one render and dies with it (`server/render/token.ts`).
 * It opens what a composition draws from — not `out/`, which is what it is in
 * the middle of writing.
 */
fileRoutes.get('/render-files/:token/*', async (c) => {
  const token = c.req.param('token')
  const projectId = projectOfRenderToken(token)
  if (!projectId) throw notFound('This file')
  const abs = mediaFile(projectId, `/render-files/${token}/`, c.req.path, MEDIA_DIRS)
  return serveFile(abs, c.req.header('range'), { request: c.req.raw.headers })
})

/** The caption font, used by both the renderer and the browser Player. */
fileRoutes.get('/static/fonts/:name', async (c) => {
  const name = path.basename(c.req.param('name'))
  if (!/\.(ttf|otf|woff2?)$/i.test(name)) throw notFound('This font')
  const abs = path.join(FONTS_DIR, name)
  if (!abs.startsWith(FONTS_DIR)) throw notFound('This font')
  const hashed = /\.[0-9a-f]{8,}\.[^.]+$/i.test(name)
  return serveFile(abs, c.req.header('range'), { request: c.req.raw.headers, immutable: hashed })
})
