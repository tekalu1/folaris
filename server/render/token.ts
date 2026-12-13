import crypto from 'node:crypto'

/**
 * How the renderer gets at a video's files without being signed in.
 *
 * The renderer fetches the pictures and the voices
 * from this server over 127.0.0.1, and it has no session cookie. "Trust
 * whatever comes from loopback" is not an answer: the chat's agent runs in the
 * same container, and anything it can be talked into fetching would arrive
 * from loopback too.
 *
 * So each render is given a token of its own. It is random, it names exactly
 * one project, it opens only that project's media directories, and it stops
 * working the moment the render ends.
 */

const live = new Map<string, string>()

export function issueRenderToken(projectId: string): string {
  const token = crypto.randomBytes(32).toString('base64url')
  live.set(token, projectId)
  return token
}

export function revokeRenderToken(token: string): void {
  live.delete(token)
}

/** The project a live token opens, or null. */
export function projectOfRenderToken(token: string): string | null {
  return live.get(token) ?? null
}
