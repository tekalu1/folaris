import { isProjectId } from './lib/paths'

/**
 * The addresses of the legacy editor screens, and where they are now.
 *
 * They are taken from the old app's router (main: `/`, `/p/new`, `/p/:id`,
 * `/admin`, `/admin/users`, `/help`, and everything else to `/`). The new app
 * has the same list except that making a video is a window on the list, and
 * the admin tabs are in the query string.
 */

const PROJECT_PATH = /^\/p\/([^/]+)$/

/** Where an old path goes now, or null when it is not one of the old paths. */
export function legacyPathToNew(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (path === '/') return '/'
  if (path === '/p/new') return '/'
  if (path === '/admin') return '/admin'
  if (path === '/admin/users') return '/admin?tab=users'
  if (path === '/help') return '/help'
  const project = PROJECT_PATH.exec(path)
  if (project && isProjectId(project[1])) return `/p/${project[1]}`
  return null
}

/**
 * Where a request to the old host goes: the mapped path, or the list for
 * anything the old app did not know (its router ended with `*` -> `/`).
 */
export function legacyHostTarget(pathname: string): string {
  return legacyPathToNew(pathname) ?? '/'
}
