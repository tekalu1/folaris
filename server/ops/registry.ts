import { z } from 'zod'
import { AppError } from '../lib/errors'
import type { ToolCtx } from '../tools/context'

/**
 * The ledger of operations: one definition per thing a person can do on the
 * screen, and the only source of both the HTTP routes the screen calls
 * (`surfaces/http.ts`) and the tools the agent holds (`surfaces/mcp.ts`).
 *
 * The rules a definition must keep are checked here, when the module is read —
 * which every test and every server start does — so a definition that breaks
 * one stops `pnpm test` rather than shipping. What cannot be checked from one
 * definition alone (every route is an op or has a written reason, the tools
 * the agent sees are exactly the ledger's) is checked in `ops.test.ts`.
 */

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

interface OpHttp {
  method: HttpMethod
  /** Under `/api`. A project op's starts with `/projects/:id`, which is what puts it behind the owner check. */
  path: string
  /** `project`: answer with the whole project view (what the screen re-renders from), not the op's own result. */
  answer?: 'project'
  status?: 200 | 201 | 202
}

/** Who is asking, and — for a project op — which of their videos it is about. */
interface OpCtxBase {
  userId: string
  /**
   * The name the call is recorded under: the op's tool name from the agent,
   * `manual` from the screen — which is how a version says who made it.
   */
  tool: string
  signal?: AbortSignal
}
type ProjectOpCtx = OpCtxBase & ToolCtx
type UserOpCtx = OpCtxBase

type OpScope = 'project' | 'user'
type CtxOf<S extends OpScope> = S extends 'project' ? ProjectOpCtx : UserOpCtx

interface OpCommon<S extends OpScope, I extends z.ZodObject> {
  id: string
  /** The tool name the agent and the chat cards know it by. Defaults to the id with `.` as `_`. */
  tool?: string
  /** Omitted for an op only the agent uses (reading a web page, writing notes). */
  http?: OpHttp
  scope: S
  /** One line of Japanese: what it does, as `list_ops` shows it. */
  summary: string
  /** The arguments. The ledger makes it strict and adds `projectId` for the agent's side; never write `projectId` here. */
  input: I
  /** Arguments that pass `input` — shown by `list_ops`, and what the owner-fence test calls every op with. */
  example: z.input<I>
  run: (ctx: CtxOf<S>, args: z.output<I>) => Promise<unknown>
}

/**
 * A `direct` op is one of the tools the agent holds by name (the ones it uses
 * in nearly every video). A `catalog` op is found with `list_ops` and called
 * with `call_op`, which keeps what the agent reads on every turn the same size
 * however many ops are added.
 */
type OpDef<S extends OpScope, I extends z.ZodObject> = OpCommon<S, I> &
  (
    | { ai: 'direct'; title: string; description: string }
    | { ai: 'catalog'; title?: string; description?: string }
  )

/** A checked definition, its types erased so ops of every shape can sit in one list. */
export interface Op {
  id: string
  tool: string
  http?: OpHttp
  scope: OpScope
  ai: 'direct' | 'catalog'
  summary: string
  title?: string
  description?: string
  /** Strict: an argument the op does not know is refused, not silently dropped. */
  input: z.ZodObject
  example: Record<string, unknown>
  run: (ctx: ProjectOpCtx | UserOpCtx, args: Record<string, unknown>) => Promise<unknown>
}

const ID = /^[a-z]+\.[a-z][a-z_]*$/
const TOOL = /^[a-z][a-z_]*$/
const PROJECT_PATH = /^\/projects\/:id(\/|$)/

function refuse(id: string, why: string): never {
  throw new Error(`defineOp(${id}): ${why}`)
}

/** The first thing wrong with `value`, as one line a person can act on. */
function shapeError(error: z.ZodError): string {
  const issue = error.issues[0]
  const where = issue?.path.length ? issue.path.join('.') : 'Arguments'
  return `${where}: ${issue?.message ?? 'Invalid format'}`
}

export function defineOp<S extends OpScope, I extends z.ZodObject>(def: OpDef<S, I>): Op {
  const { id } = def
  if (!ID.test(id)) refuse(id, 'Use domain.verb with lowercase letters and underscores')
  const tool = def.tool ?? id.replace('.', '_')
  if (!TOOL.test(tool)) refuse(id, `tool“${tool}” must use lowercase letters and underscores`)
  if (!def.summary?.trim() || def.summary.includes('\n')) refuse(id, 'Provide a one-line summary')
  if (def.ai === 'direct' && (!def.title?.trim() || !def.description?.trim())) {
    refuse(id, 'Direct operations require title and description')
  }
  if (!(def.input instanceof z.ZodObject)) refuse(id, 'Use z.object for input')
  if ('projectId' in def.input.shape) refuse(id, 'Do not include projectId in input')
  if (def.scope !== 'project' && def.scope !== 'user') refuse(id, 'Scope must be project or user')
  if (def.http) {
    const { path } = def.http
    if (def.scope === 'project' && !PROJECT_PATH.test(path)) {
      refuse(id, `Project paths must start with /projects/:id${path}`)
    }
    if (def.scope === 'user' && PROJECT_PATH.test(path)) {
      refuse(id, `Use project scope for /projects/:id${path}`)
    }
    for (const [, name] of path.matchAll(/:([A-Za-z]+)/g)) {
      if (name === 'id') continue
      if (!(name in def.input.shape)) refuse(id, `Path parameter :${name} is missing from input`)
    }
  }
  const input = def.input.strict()
  const tried = input.safeParse(def.example)
  if (!tried.success) refuse(id, `Invalid example (${shapeError(tried.error)})`)
  return {
    id,
    tool,
    http: def.http,
    scope: def.scope,
    ai: def.ai,
    summary: def.summary,
    title: def.title,
    description: def.description,
    input,
    example: def.example as Record<string, unknown>,
    run: def.run as Op['run'],
  }
}

/** A picture an op hands the agent to look at. */
export interface Picture {
  data: string
  mimeType: string
}

const PICTURES = Symbol('pictures')

/**
 * An op's answer that also carries pictures. The key is a symbol, so `JSON.stringify` — the
 * HTTP answer and the JSON text part — never carries the bytes.
 */
export function withPictures<T extends object>(value: T, pictures: Picture[]): T {
  return Object.assign(value, { [PICTURES]: pictures })
}


/** Reserved operation names; no op may take one. */
const RESERVED_TOOLS = new Set(['list_ops', 'call_op'])

export interface Registry {
  ops: Op[]
  byId: Map<string, Op>
}

export function createRegistry(ops: Op[]): Registry {
  const byId = new Map<string, Op>()
  const tools = new Set<string>()
  const routes = new Set<string>()
  for (const op of ops) {
    if (byId.has(op.id)) throw new Error(`createRegistry: id“${op.id}” is duplicated`)
    if (RESERVED_TOOLS.has(op.tool)) throw new Error(`createRegistry: tool“${op.tool}” is reserved by the registry (${op.id})`)
    if (tools.has(op.tool)) throw new Error(`createRegistry: tool“${op.tool}” is duplicated (${op.id})`)
    if (op.http) {
      const route = `${op.http.method} ${op.http.path}`
      if (routes.has(route)) throw new Error(`createRegistry: ${route} is duplicated (${op.id})`)
      routes.add(route)
    }
    byId.set(op.id, op)
    tools.add(op.tool)
  }
  return { ops, byId }
}

/** Arguments from outside, checked against the op's shape — the same check for the screen and the agent. */
export function parseArgs(op: Op, raw: unknown): Record<string, unknown> {
  const parsed = op.input.safeParse(raw ?? {})
  if (!parsed.success) {
    throw new AppError('bad_input', `Invalid input (${shapeError(parsed.error)}).`)
  }
  return parsed.data as Record<string, unknown>
}

