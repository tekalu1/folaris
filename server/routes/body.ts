import type { MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'

/**
 * The largest JSON request the API reads. Media uploads have their own checks
 * for remaining storage and, for chunked uploads, the size of each chunk.
 */
const MAX_JSON_BODY = 1024 * 1024

const UPLOAD_PATH = /^\/api\/projects\/[^/]+\/beats\/[^/]+\/image\/?$/

const jsonLimit = bodyLimit({
  maxSize: MAX_JSON_BODY,
  onError: (c) => c.json({ error: { code: 'too_large', message: 'Request exceeds 1 MB.' } }, 413),
})

/** Caps every `/api/*` body at `MAX_JSON_BODY`, except the upload route's. */
export const apiBodyLimit: MiddlewareHandler = (c, next) =>
  UPLOAD_PATH.test(c.req.path) || (c.req.method === 'PUT' && /^\/api\/uploads\/[^/]+$/.test(c.req.path))
    ? next()
    : jsonLimit(c, next)

/** A JSON body, or an empty object — a missing body is not an error here. */
export async function jsonBody(c: {
  req: { json: () => Promise<unknown> }
}): Promise<Record<string, unknown>> {
  try {
    const body = await c.req.json()
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
