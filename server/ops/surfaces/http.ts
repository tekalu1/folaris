import { type Context, Hono } from 'hono'
import { projectView } from '../../artifacts/index'
import { userOf } from '../../local-user'
import { jsonBody } from '../../routes/body'
import { registry } from '../index'
import { type Op, parseArgs } from '../registry'
import { runRecorded } from '../execute'

/**
 * The screen's API, generated from the ledger.
 *
 * Every op with an `http` entry becomes one route here and nowhere else, so the
 * screen and the agent cannot drift apart: the button and the tool run the same
 * `run` with the same checked arguments. A screen call is recorded as
 * `tool: 'manual'`, which is what the artifacts' history has always called a
 * hand edit.
 *
 * The fences (`requireUser`, `requireProjectAccess`) are not repeated here:
 * these routes are mounted behind them in `server/index.ts`, like the rest of
 * `/api`, and a project op's path always starts with `/projects/:id`
 * (`defineOp` refuses one that does not), so the project fence covers it.
 */
export const opRoutes = new Hono()

async function argsOf(c: Context, op: Op): Promise<Record<string, unknown>> {
  const { id: _projectId, ...params } = c.req.param() as Record<string, string>
  const from = op.http?.method === 'GET' ? c.req.query() : await jsonBody(c)
  return { ...from, ...params }
}

for (const op of registry.ops) {
  const http = op.http
  if (!http) continue
  opRoutes.on(http.method, http.path, async (c) => {
    const args = parseArgs(op, await argsOf(c, op))
    const userId = userOf(c).id
    if (op.scope === 'project') {
      const projectId = c.req.param('id') as string
      const value = await runRecorded({ projectId, userId, signal: c.req.raw.signal, tool: 'manual', shortView: c.req.header('x-studio-view') === 'short' }, op, args)
      return c.json(http.answer === 'project' ? await projectView(projectId) : value, http.status ?? 200)
    }
    return c.json(await runRecorded({ userId, tool: 'manual' }, op, args), http.status ?? 200)
  })
}


