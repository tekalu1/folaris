import fs from 'node:fs/promises'
import { audioTracks } from 'xinema'
import { mixAudio, renderVideo } from 'xinema/node'
import { renderVideoWithModels } from 'xinema/node-3d'
import { createMainComposition } from '../../video/Main'
import { hasModel, MODEL_LIMITS } from '../../shared/objects'
import type { EngineRequest } from './engine'
import { levelMix } from './loudness'

export async function render(request: EngineRequest): Promise<void> {
  const { props, outputFile, signal, onProgress } = request
  signal?.throwIfAborted()
  const comp = createMainComposition(props.fontUrl, props.format)
  // The sound is mixed and brought to the export's loudness first, then put in once.
  const sound = audioTracks(comp, props).length > 0 ? `${outputFile}.sound.wav` : undefined
  try {
    if (sound) await levelMix(await mixAudio(comp, props, { signal }), sound, signal)
    signal?.throwIfAborted()
    let totalFrames = 0
    const options = {
      out: outputFile,
      audio: sound ?? (false as const),
      signal,
      onProgress: (done: number, total: number) => {
        totalFrames = total
        const ratio = total <= 0 ? 0 : Math.min(0.98, (done / total) * 0.98)
        onProgress({
          ratio,
          renderedFrames: done,
          encodedFrames: done,
          totalFrames: total,
          stage: done < total ? 'drawing' : 'encoding',
        })
      },
    }
    if (hasModel(props.timeline?.tracks ?? props.tracks ?? [])) {
      await renderVideoWithModels(comp, props, {
        ...options,
        memoryLimitBytes: MODEL_LIMITS.exportMemoryBytes,
        runtimeOverheadBytes: MODEL_LIMITS.exportOverheadBytes,
      })
    } else {
      await renderVideo(comp, props, options)
    }
    signal?.throwIfAborted()
    onProgress({
      ratio: 1,
      renderedFrames: totalFrames,
      encodedFrames: totalFrames,
      totalFrames,
      stage: 'muxing',
    })
  } finally {
    if (sound) await fs.rm(sound, { force: true }).catch(() => undefined)
  }
}
