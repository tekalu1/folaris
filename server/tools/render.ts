import fs from 'node:fs/promises'
import type { RenderParts } from '../../shared/types'
import { composeBeats, composeTimeline } from '../artifacts/compose'
import { identifyBackgrounds } from '../artifacts/backgrounds'
import { refuseIfRunning, withRunning } from '../artifacts/running'
import { assetTargets, audioTargets } from '../artifacts/status'
import { readArtifact, readArtifacts, saveArtifact } from '../artifacts/store'
import { AppError, stopIfCancelled } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { dispatchRender } from '../render/dispatch'
import { RENDER_OUTPUT } from '../render/render'
import { type ToolResult, requireBrief } from './brief'
import { type ToolCtx, runTool } from './context'
import { generateImage } from './images'
import { synthesize } from './audio'
import { renderContent } from '../render/props'
import { FPS } from '../../shared/style'

export async function render(ctx: ToolCtx, wanted: RenderParts = {}): Promise<ToolResult> {
  refuseIfRunning(ctx.projectId, 'render', 'An export is already in progress. Please wait.')

  const parts = partsOf(wanted)
  return runTool(ctx, 'render', wanted, 'Exporting video…', async (progress) => {
    await requireBrief(ctx.projectId)
    const beatsArtifact = await readArtifact(ctx.projectId, 'beats')
    if (!beatsArtifact || beatsArtifact.body.beats.length === 0) {
      throw new AppError('empty_project', 'No scenes yet. Split the script into scenes first.')
    }

    // Whatever is to be made again is made first, in the same turn, so the
    // video that comes out is the one the current beats describe.
    await ensureUpstream(ctx, progress)
    stopIfCancelled(ctx.signal)

    const artifacts = await readArtifacts(ctx.projectId)
    const full = await identifyBackgrounds(ctx.projectId, composeBeats(artifacts))
    const { timeline, music } = composeTimeline(artifacts)
    const content = renderContent(full, timeline, music, parts)
    const durationSec = content.totalFrames / FPS
    const current = await readArtifact(ctx.projectId, 'render')

    const version = await withRunning(ctx.projectId, ['render'], async () => {
      // Waiting for a renderer happens inside `dispatchRender`, which is inside
      // `withRunning`, so a second render of this video is still refused while
      // this one is in the line.
      {
        stopIfCancelled(ctx.signal)
        progress.label('Exporting video…')
        let lastPercent = -10
        const file = await dispatchRender(
          {
            id: ctx.projectId,
            ...content,
            ...(artifacts.brief?.body.voice?.gainDb ? { voiceGainDb: artifacts.brief.body.voice.gainDb } : {}),
            // The export's size follows the work's shape; a work with none stays 9:16.
            ...(artifacts.brief?.body.format ? { format: artifacts.brief.body.format } : {}),
          },
          {
            signal: ctx.signal,
            queued: progress.queued,
            onProgress: (ratio) => {
              const percent = Math.floor(ratio * 10) * 10
              // A render handed to another machine that has to be drawn again here starts from nothing.
              if (percent < lastPercent) lastPercent = -10
              if (percent > lastPercent) {
                lastPercent = percent
                progress.label(`Exporting video (${percent}%)`)
              }
            },
          },
        )
        progress.state({ phase: 'saving', label: 'Saving video' })
        const envelope = await saveArtifact(ctx.projectId, {
          kind: 'render',
          body: {
            file,
            durationSec,
            renderedAt: new Date().toISOString(),
            // Stat'd once, here, rather than on every request for the download
            // screen: the file does not change after this line.
            sizeBytes: await sizeOf(ctx.projectId, file),
            parts,
          },
          producedBy: { tool: 'render', chatId: ctx.chatId },
        })
        return envelope.version
      }
    })

    const mmss = `${Math.floor(durationSec / 60)}:${String(Math.round(durationSec % 60)).padStart(2, '0')}`
    return {
      result: {
        ok: true,
        kind: 'render',
        version,
        summary: mmss,
        file: RENDER_OUTPUT,
        durationSec,
      } as ToolResult,
      label: 'Video ready',
      detail: mmss,
      refs: [{ kind: 'render' as const, version }],
      logged: { kind: 'render' as const, from: current?.version, to: version, summary: mmss },
    }
  })
}

/** The switches, with everything not mentioned left in. */
function partsOf(wanted: RenderParts): Required<RenderParts> {
  return { captions: wanted.captions !== false, bgm: wanted.bgm !== false, voice: wanted.voice !== false }
}

/** The finished file's size, or nothing when it cannot be read. */
async function sizeOf(projectId: string, file: string): Promise<number | undefined> {
  try {
    return (await fs.stat(projectFile(projectId, file))).size
  } catch {
    return undefined // a size is a nicety, never a reason to lose the render
  }
}

/** Pictures and voices for every scene that is missing one, before drawing. */
async function ensureUpstream(
  ctx: ToolCtx,
  progress: { label(text: string): void },
): Promise<void> {
  const artifacts = await readArtifacts(ctx.projectId)

  const needPictures = assetTargets(artifacts).map((b) => b.id)
  const needVoices = audioTargets(artifacts).map((b) => b.id)
  if (needPictures.length === 0 && needVoices.length === 0) return

  progress.label('Preparing images and audio…')
  // The two halves share nothing but the artifact lock, so they run together
  // and a failure on one side still lets the other finish.
  const inner = { ...ctx, chatId: undefined }
  const settled = await Promise.allSettled([
    needPictures.length > 0 ? generateImage(inner, { beatIds: needPictures }) : Promise.resolve(),
    needVoices.length > 0 ? synthesize(inner, { beatIds: needVoices }) : Promise.resolve(),
  ])
  const failed = settled.find((r) => r.status === 'rejected')
  if (failed?.status === 'rejected') throw failed.reason
}
