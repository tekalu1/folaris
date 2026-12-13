import type { ActivityUpdate } from '../lib/activity'
import type { EngineProgress } from './engine'

export const RENDER_OUTPUT = 'out/video.mp4'

/**
 * What the screen is told for one report from the engine. The same words
 * whether the engine ran here or on somebody else's machine, so the progress
 * bar and the chat cannot tell the two apart.
 */
export function activityOf(progress: EngineProgress): ActivityUpdate {
  const drawing = progress.stage === 'drawing'
  return {
    phase: drawing ? 'rendering' : 'saving',
    label: drawing ? 'Rendering frames' : progress.stage === 'muxing' ? 'Combining video and audio' : 'Encoding video',
    render: { rendered: progress.renderedFrames, encoded: progress.encodedFrames, total: progress.totalFrames },
  }
}
