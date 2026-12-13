import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { ProjectEvent } from '../../shared/types'
import { projectStatus, projectView, readArtifact } from '../artifacts/index'
import { bus, projectKey } from '../bus'
import { AppError } from '../lib/errors'
import { type RunOptions, isRunStage, startRun } from '../runs/index'
import { jsonBody } from './body'
import { createVideo } from '../projects/create'
import { requestPlan, requestStudioMake } from '../chat/plan'
import { receiveBeatImage } from '../uploads/sessions'
import { currentUser, userOf } from '../local-user'
import { documents } from '../documents/wiring'

export const projectRoutes = new Hono()

projectRoutes.get('/projects/:id/documents/:docId/pages/:page', async c => {
  const { id, docId, page } = c.req.param()
  const image = await documents.page(id, docId, Number(page), Number(c.req.query('width') ?? 1000), c.req.query('citationId'))
  return new Response(new Uint8Array(image), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store' } })
})

function fileFrom(body: Record<string, unknown>): File {
  const file = body.file
  if (!(file instanceof File)) throw new AppError('no_file', 'Choose a PDF first.')
  return file
}

// Even older clients sending start:true must wait for documents before planning.
projectRoutes.post('/projects', async c => {
  const body = await jsonBody(c)
  return c.json(await createVideo({ ...body, start: false }, userOf(c)), 201)
})

projectRoutes.get('/projects/:id', async (c) => c.json(await projectView(c.req.param('id'))))

projectRoutes.get('/projects/:id/status', async (c) =>
  c.json(await projectStatus(c.req.param('id'))),
)

/* -------------------------------------------------------------- the buttons */

projectRoutes.post('/projects/:id/plan', async (c) => {
  const id = c.req.param('id')
  const view = await documents.status(id)
  const evidence = (await readArtifact(id, 'research'))?.body.evidence
  if (!evidence?.facts.length || view.stale || (view.documents.length &&
      (view.reading.status !== 'verified' || view.reading.version !== evidence.reading.version))) {
    throw new AppError('unreadable', 'Add PDFs and verify findings before planning.', 409)
  }
  const chat = await requestPlan(id, userOf(c))
  return c.json({ ok: true, chatId: chat.id }, 202)
})

projectRoutes.post('/projects/:id/studio/make', async (c) => {
  const chat = await requestStudioMake(c.req.param('id'), userOf(c))
  return c.json({ ok: true, chatId: chat.id }, 202)
})

projectRoutes.post('/projects/:id/run/:stage', async (c) => {
  const stage = c.req.param('stage')
  if (!isRunStage(stage)) throw new AppError('bad_stage', 'That stage is unavailable.', 404)
  const run = await startRun(c.req.param('id'), stage, runOptions(await jsonBody(c)))
  return c.json({ ok: true, runId: run.runId, stage: run.stage }, 202)
})

function runOptions(body: Record<string, unknown>): RunOptions {
  const beatIds = Array.isArray(body.beatIds)
    ? body.beatIds.filter((id): id is string => typeof id === 'string')
    : undefined
  const what = body.what
  const way = body.way
  return {
    beatIds: beatIds && beatIds.length > 0 ? beatIds : undefined,
    all: body.all === true,
    what: what === 'image' || what === 'audio' || what === 'both' ? what : undefined,
    way: way === 'auto' || way === 'generate' || way === 'web' ? way : undefined,
    parts: {
      captions: body.captions !== false,
      bgm: body.bgm !== false,
      voice: body.voice !== false,
    },
  }
}

projectRoutes.post('/projects/:id/beats/:beatId/image', async (c) => {
  const id = c.req.param('id')
  const beatId = c.req.param('beatId')
  const file = fileFrom(await c.req.parseBody())
  await receiveBeatImage(userOf(c), id, beatId, file)
  return c.json(await projectView(id))
})

/* ----------------------------------------------------------------- events */

/** The stage rail, live. The chat has its own stream; this one is for the panel. */
projectRoutes.get('/projects/:id/events', async (c) => {
  const id = c.req.param('id')
  const viewer = userOf(c).id

  return streamSSE(c, async (stream) => {
    let closed = false
    const pending: ProjectEvent[] = []
    let flushing: Promise<void> = Promise.resolve()

    const send = (event: ProjectEvent): void => {
      pending.push(event)
      flushing = flushing.then(async () => {
        const next = pending.shift()
        if (!next || closed) return
        await stream.writeSSE({ event: next.type, data: JSON.stringify(next) })
      })
    }

    const listener = (event: ProjectEvent): void => send(event)
    bus.on(projectKey(id), listener)
    stream.onAbort(() => {
      closed = true
      bus.off(projectKey(id), listener)
    })

    send({ type: 'status', status: await projectStatus(id) })

    while (!closed) {
      await stream.sleep(15_000)
      if (closed) break
      // A stream outlives the request that opened it: signed out or switched
      // off since then means it ends here.
      if ((await currentUser(c))?.id !== viewer) break
      await stream.writeSSE({ event: 'ping', data: '{}' })
    }
    bus.off(projectKey(id), listener)
  })
})
