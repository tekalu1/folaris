import type { Context, MiddlewareHandler } from 'hono'
import { readMeta } from './artifacts/store'
import { resolveChat } from './chat/store'
import { AppError, notFound } from './lib/errors'
import { isProjectId } from './lib/paths'

export interface UserRecord { id: string }

/** The one owner of a local Folaris installation. */
export const LOCAL_USER: UserRecord = {
  id: 'local-user',
}

export async function currentUser(_c: Context): Promise<UserRecord> {
  return LOCAL_USER
}

export function userOf(_c: Context): UserRecord {
  return LOCAL_USER
}

export async function findUserById(id: string): Promise<UserRecord | null> {
  return id === LOCAL_USER.id ? LOCAL_USER : null
}



export async function ownsProject(user: UserRecord, projectId: string): Promise<boolean> {
  if (!isProjectId(projectId)) return false
  const meta = await readMeta(projectId)
  return !!meta?.ownerId && meta.ownerId === user.id
}

export const requireProjectAccess: MiddlewareHandler = async (c, next) => {
  const id = c.req.param('id') ?? ''
  if (!(await ownsProject(userOf(c), id))) throw notFound('this video')
  await next()
}

export const requireChatAccess: MiddlewareHandler = async (c, next) => {
  const missing = notFound('this chat')
  let projectId: string
  try {
    projectId = (await resolveChat(c.req.param('chatId') ?? '')).projectId
  } catch (err) {
    if (err instanceof AppError) throw missing
    throw err
  }
  if (!(await ownsProject(userOf(c), projectId))) throw missing
  await next()
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export const guardOrigin: MiddlewareHandler = async (c, next) => {
  if (SAFE_METHODS.has(c.req.method)) return next()
  const site = c.req.header('sec-fetch-site')
  if (site) {
    if (site === 'same-origin' || site === 'none') return next()
    throw new AppError('cross_site', 'Cross-site changes are not accepted.', 403)
  }
  const origin = c.req.header('origin')
  if (!origin) return next()
  const host = c.req.header('x-forwarded-host') ?? c.req.header('host')
  let originHost = ''
  try {
    originHost = new URL(origin).host
  } catch {
    // Refused below.
  }
  if (!originHost || originHost !== host) throw new AppError('cross_site', 'Cross-site changes are not accepted.', 403)
  await next()
}
