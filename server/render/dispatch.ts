import { throwIfAborted } from '../lib/activity'
import { AppError } from '../lib/errors'
import { tryRenderSlot, waitRenderSlot } from '../lib/render-slot'
import { renderProject, type RenderInput } from './render'
export interface DispatchOptions {
  signal?: AbortSignal
  onProgress?: (ratio: number) => void
  port?: number
  /** Waits for a place; shows the user that the server is busy while it does. */
  queued: <T>(wait: (signal: AbortSignal) => Promise<T>) => Promise<T>
}

export async function dispatchRender(project: RenderInput, opts: DispatchOptions): Promise<string> {
  if (project.beats.length === 0) {
    throw new AppError('empty_project', 'No scenes. Split the script into scenes first.')
  }
  const here = { onProgress: opts.onProgress, port: opts.port, signal: opts.signal }

  const now = tryRenderSlot()
  if (now) {
    try {
      return await renderProject(project, here)
    } finally {
      now()
    }
  }
  const release = await opts.queued(waitRenderSlot)
  try {
    throwIfAborted(opts.signal)
    return await renderProject(project, here)
  } finally {
    release()
  }
}
