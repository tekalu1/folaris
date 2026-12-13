import fs from 'node:fs/promises'
import path from 'node:path'
import type { Hono } from 'hono'
import { serveFile } from './routes/files'

/**
 * The built web app, served from this same origin.
 *
 * Nothing here asks who is calling: the page and its files are the same for
 * everyone, and the app decides for itself what to show someone who is not
 * signed in (the sign-in screen, and `/help`, which is for people who have not
 * been let in yet too). What is behind the sign-in is `/api` and `/files`,
 * which are mounted — and fenced — before this and never fall through to it
 * without a session.
 *
 * Any path that is not a file in the build is the app's entry page, so that a
 * deep link (`/p/abc`, `/help#make`) opens the right screen.
 */
export function mountWebApp(app: Hono, distDir: string): void {
  app.get('*', async (c) => {
    const rel = decodeURIComponent(c.req.path).replace(/^\/+/, '')
    const candidate = path.resolve(distDir, rel)
    if (rel && candidate.startsWith(distDir + path.sep)) {
      try {
        const stat = await fs.stat(candidate)
        // Vite names everything under /assets by its content hash: safe to keep for a year.
        if (stat.isFile()) return serveFile(candidate, c.req.header('range'), { request: c.req.raw.headers, immutable: rel.startsWith('assets/') })
      } catch {
        /* fall through to the SPA entry */
      }
    }
    return serveFile(path.join(distDir, 'index.html'), undefined, { request: c.req.raw.headers })
  })
}
