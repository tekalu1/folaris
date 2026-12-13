import type { BrowseProvider } from '../index'
import { webSearch } from './web-search'

/**
 * Open image APIs (Wikimedia Commons + Openverse). `agent-browser` is still
 * used, but only from inside this provider and only when the query names a
 * page — see web-search.ts.
 */
export function getBrowse(): BrowseProvider {
  return webSearch
}
