import fs from 'node:fs/promises'
import path from 'node:path'
import { canvasOf } from '../../../shared/style'
import { stillToClip } from '../../lib/clip'
import { abortableDelay } from '../../lib/activity'
import { AppError } from '../../lib/errors'
import type { VideoProvider, VideoRequest } from '../index'
import { renderPlaceholder } from '../image/mock'
import { ensureDir } from '../../lib/ensure-dir'

/** How long the pretend generation takes; the tests set it to 0. */
function delayMs(): number {
  const raw = Number(process.env.VIDEO_MOCK_DELAY_MS)
  return Number.isFinite(raw) && raw >= 0 ? raw : 1500
}

/**
 * Only for tests and the dev stub, chosen by `VIDEO_PROVIDER=mock` — never a
 * stand-in for a missing model.
 *
 * A clip that is one picture held for the requested time: the picture the clip
 * was to start from, or the same gradient the mock image provider draws. It
 * takes a moment and walks through the phases a real job does, so a screen
 * built against it shows what it will show against the real thing.
 */
export const mockVideo: VideoProvider = {
  name: 'mock',
  async options() {
    return { provider: 'mock', durations: null, image: true, cropped: false }
  },
  async generate(req: VideoRequest, outFile, ctl) {
    const started = Date.now()
    ctl?.onProgress?.({ phase: 'submitting' })
    const step = delayMs() / 2
    ctl?.onProgress?.({ phase: 'generating', providerJobId: 'mock' })
    await abortableDelay(step, ctl?.signal)
    ctl?.onProgress?.({ phase: 'downloading', providerJobId: 'mock' })
    await abortableDelay(step, ctl?.signal)

    await ensureDir(path.dirname(outFile))
    const temp = `${outFile}.png`
    try {
      let picture = temp
      if (req.image && 'file' in req.image) picture = req.image.file
      else {
        const { width, height } = canvasOf(req.format)
        await fs.writeFile(temp, renderPlaceholder(req.prompt, width, height))
      }
      await stillToClip(picture, req.durationSec, outFile, req.format)
    } catch (err) {
      throw new AppError('video_mock', 'Cannot create test video.', 500, { cause: err })
    } finally {
      await fs.rm(temp, { force: true }).catch(() => {})
    }
    return { model: 'mock', durationSec: req.durationSec, seconds: (Date.now() - started) / 1000, providerJobId: 'mock' }
  },
}
