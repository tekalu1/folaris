import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { replaceFile } from '../lib/atomic-write'
import { activitySignal, checkActivity, reportActivity, throwIfAborted } from '../lib/activity'
import { AppError } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { ensureDir } from '../lib/ensure-dir'
import { renderWithEngine } from './engine'
import { voiceLevels } from './loudness'
import { localBase, videoPropsFor, type RenderInput } from './props'
import { RENDER_OUTPUT, activityOf } from './report'
import { issueRenderToken, revokeRenderToken } from './token'

export { RENDER_OUTPUT }
export type { RenderInput }

/**
 * Draws a video on this server, in this process: the way it has always been
 * done, and the way out when nobody else's machine is wanted or answering.
 * (Handing a render out is `./remote.ts`; which of the two is `./dispatch.ts`.)
 */
export async function renderProject(
  project: RenderInput,
  opts: { onProgress?: (progress: number) => void; port?: number; signal?: AbortSignal } = {},
): Promise<string> {
  if (project.beats.length === 0) {
    throw new AppError('empty_project', 'No scenes. Split the script into scenes first.')
  }

  const signal = activitySignal(opts.signal)
  throwIfAborted(signal)
  reportActivity({ phase: 'preparing', label: 'Preparing to render the video' })

  // From here to the end of the render, and not a moment longer.
  const token = issueRenderToken(project.id)
  try {
    const drawn = videoPropsFor(project, token, localBase(opts.port))
    // Each voice is measured here, where its file is, and evened out in the mix (`./loudness.ts`).
    const voiceLevelDb = await voiceLevels(drawn, (file) => projectFile(project.id, file), signal)
    const props = Object.keys(voiceLevelDb).length > 0 ? { ...drawn, voiceLevelDb } : drawn
    const outputLocation = projectFile(project.id, RENDER_OUTPUT)
    const temporaryOutput = outputLocation.replace(/\.mp4$/, `-${crypto.randomUUID()}.partial.mp4`)
    await ensureDir(path.dirname(outputLocation))
    try {
      throwIfAborted(signal)
      await renderWithEngine({
        props,
        outputFile: temporaryOutput,
        signal,
        onProgress: (progress) => {
          opts.onProgress?.(progress.ratio)
          reportActivity(activityOf(progress))
        },
      })
      throwIfAborted(signal)
      checkActivity()
      await replaceFile(temporaryOutput, outputLocation)
    } finally {
      await fs.rm(temporaryOutput, { force: true }).catch(() => undefined)
    }
  } finally {
    revokeRenderToken(token)
  }
  return RENDER_OUTPUT
}
