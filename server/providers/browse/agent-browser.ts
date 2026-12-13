import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { AppError } from '../../lib/errors'
import { abortableDelay, activitySignal, checkActivity } from '../../lib/activity'
import type { BrowseProvider } from '../index'
import { ensureDir } from '../../lib/ensure-dir'

const run = promisify(execFile)

const BIN = process.env.AGENT_BROWSER_BIN || 'agent-browser'
const SESSION = 'folaris'

let availability: Promise<boolean> | null = null

async function ab(args: string[], timeout = 90_000): Promise<string> {
  const { stdout } = await run(BIN, ['--session', SESSION, ...args], {
    signal: activitySignal(),
    windowsHide: true,
    timeout,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, AGENT_BROWSER_DEFAULT_TIMEOUT: '45000' },
  })
  return stdout
}

/** `--json` wrapping differs between releases; unwrap defensively. */
function parseCliJson(stdout: string): unknown {
  const text = stdout.trim()
  if (!text) return null
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return text
  }
  for (let i = 0; i < 3; i++) {
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value)
        continue
      } catch {
        return value
      }
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const obj = value as Record<string, unknown>
      const inner = obj.result ?? obj.value ?? obj.data ?? obj.output
      if (inner !== undefined) {
        value = inner
        continue
      }
    }
    break
  }
  return value
}

interface Candidate {
  src: string
  page?: string
  alt?: string
  w?: number
  h?: number
}

/** The first http(s) URL in a query — the page the user asked us to look at. */
function urlIn(query: string): string | undefined {
  return query.match(/https?:\/\/[^\s"'<>）」]+/i)?.[0]
}

const COLLECT_JS = `JSON.stringify([...document.querySelectorAll('img')].map(i => ({
  src: i.currentSrc || i.src,
  alt: i.alt || '',
  page: (i.closest('a') && i.closest('a').href) || '',
  w: i.naturalWidth || 0,
  h: i.naturalHeight || 0
})).filter(x => x.src && !x.src.startsWith('data:') && x.w >= 200 && x.h >= 200))`

export const agentBrowser: BrowseProvider = {
  name: 'agent-browser',

  available(): Promise<boolean> {
    if (!availability) {
      availability = run(BIN, ['--version'], { timeout: 15_000 })
        .then(() => true)
        .catch(() => false)
    }
    return availability
  },

  /**
   * Opens one page and takes its biggest picture. Only reached when the query
   * names a page: searching goes through the open APIs in web-search.ts, which
   * need no browser and actually find things.
   */
  async fetchImage(query: string, outFile: string): Promise<{ credit: string }> {
    if (!(await this.available())) {
      throw new AppError(
        'browse_unavailable',
        'AI image search unavailable here.',
        501,
      )
    }
    const url = urlIn(query)
    if (!url) {
      throw new AppError('no_result', 'Page URL not found.', 404)
    }

    await ab(['open', url])
    // Give lazy-loaded thumbnails a moment to attach.
    await abortableDelay(1500, activitySignal())

    const raw = parseCliJson(await ab(['eval', COLLECT_JS, '--json']))
    const candidates = (Array.isArray(raw) ? raw : []) as Candidate[]
    if (candidates.length === 0) {
      throw new AppError('no_result', 'No matching images.', 404)
    }

    // Biggest first: a page's main picture, not its logo or its avatars.
    candidates.sort((a, b) => (b.w ?? 0) * (b.h ?? 0) - (a.w ?? 0) * (a.h ?? 0))

    for (const c of candidates.slice(0, 12)) {
      checkActivity()
      try {
        const res = await fetch(c.src, { signal: activitySignal(AbortSignal.timeout(30_000)) })
        if (!res.ok) continue
        const type = res.headers.get('content-type') ?? ''
        if (!type.startsWith('image/')) continue
        const bytes = Buffer.from(await res.arrayBuffer())
        if (bytes.length < 15_000) continue // thumbnails too small to fill 1080×1920
        await ensureDir(path.dirname(outFile))
        await fs.writeFile(outFile, bytes)
        return { credit: url }
      } catch {
        /* try the next candidate */
      }
    }
    throw new AppError('no_result', 'No usable images.', 404)
  },
}
