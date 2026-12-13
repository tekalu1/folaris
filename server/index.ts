import 'dotenv/config'
import { toErrorBody } from './lib/errors'
import { APP_ROOT } from './lib/paths'
import dns from 'node:dns'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import './local-agent/mock'
import {
  guardOrigin,
  requireChatAccess,
  requireProjectAccess,
} from './local-user'
import { installNotifications } from './notify'
import { opRoutes } from './ops/surfaces/http'
import { apiBodyLimit } from './routes/body'
import { chatRoutes } from './routes/chats'
import { fileRoutes } from './routes/files'
import { healthRoutes } from './routes/health'
import { projectRoutes } from './routes/projects'
import { uploadRoutes } from './routes/uploads'
import { clearAbandonedUploadParts } from './uploads/sessions'
import { loadSettings } from './settings'
import { mountWebApp } from './web'

// On WSL2 (and some VPNs) IPv6 routes to outside APIs time out while IPv4
// works, and Node's fetch tries IPv6 first. Prefer IPv4 for every outbound call.
dns.setDefaultResultOrder('ipv4first')

export const app = new Hono()

installNotifications()
app.use('/api/*', guardOrigin)
app.use('/api/*', apiBodyLimit)
app.use('/render-files/*', cors())
app.use('/static/*', cors())

const api = new Hono()
api.route('/', healthRoutes)
api.use('/projects/:id', requireProjectAccess)
api.use('/projects/:id/*', requireProjectAccess)
api.use('/chats/:chatId', requireChatAccess)
api.use('/chats/:chatId/*', requireChatAccess)
api.route('/', opRoutes)
api.route('/', projectRoutes)
api.route('/', uploadRoutes)
api.route('/', chatRoutes)
app.route('/api', api)
app.use('/files/:id/*', requireProjectAccess)
app.route('/', fileRoutes)
const WEB_DIST = path.join(APP_ROOT, 'web', 'dist')

/** In production the built web app is served from the same origin. */
if (process.env.NODE_ENV === 'production') mountWebApp(app, WEB_DIST)

app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Not found.' } }, 404))

app.onError((err, c) => {
  const { status, body } = toErrorBody(err)
  if (status >= 500) {
    // eslint-disable-next-line no-console
    console.error('[api]', err)
  }
  return c.json(body, status as 400)
})

/**
 * A render can fail deep inside a third-party download or encoding step, where
 * the rejection never reaches our try/catch. Log it instead of killing the
 * server and every in-flight turn with it.
 */
process.on('unhandledRejection', (reason) => {
  // eslint-disable-next-line no-console
  console.error('[server] unhandled rejection:', reason)
})

export async function start(): Promise<void> {
  await loadSettings()
  await clearAbandonedUploadParts()
  const port = Number(process.env.PORT || 8787)
  serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
    // eslint-disable-next-line no-console
    console.log(`Folaris server listening on http://127.0.0.1:${info.port}`)
  })
}
const isMain =
  !!process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isMain) {
  // A refusal to start must end the process: the handler above would only log it.
  start().catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
