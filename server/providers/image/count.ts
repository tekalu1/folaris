/**
 * The picture of the "1 request" scene (`video/Count.tsx`): its last frame as a PNG, drawn by the same
 * code as the video, so the picture strip and the thumbnails show what plays. The numbers come from
 * the verified reading only (`video/count-layout.ts` `countScene`).
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import type { DocumentEvidence, Format } from '../../../shared/types'
import { canvasOf } from '../../../shared/style'
import { TEXT_FONT_FILES } from '../../../shared/text-look'
import { countScene } from '../../../video/count-layout'
import type { CountScene } from '../../../video/count-layout'
import { FONTS_DIR, projectFile } from '../../lib/paths'

/** How long the scene runs when the still is drawn: long enough for every count to land. */
const STILL_SEC = 3.4

/** The last frame of the scene, as PNG bytes, without a caption. */
export async function countStill(scene: CountScene, format?: Format | null): Promise<Uint8Array> {
  const [{ composition }, { loadAssets, prepareFrame, createFrameCanvas, drawFrame, nodePlatform }, { countNode }] = await Promise.all([
    import('xinema'),
    import('xinema/node'),
    import('../../../video/Count'),
  ])
  const canvas = canvasOf(format)
  const frames = Math.round(STILL_SEC * canvas.fps)
  const face = TEXT_FONT_FILES.gothic
  const comp = composition({
    width: canvas.width,
    height: canvas.height,
    fps: canvas.fps,
    duration: frames,
    background: '#000000',
    fonts: [{ family: face.family, src: path.join(FONTS_DIR, face.file), weight: face.weight, style: 'normal' as const }],
    render: () => [countNode(scene, frames - 1, frames, canvas)],
  })
  const assets = await loadAssets(comp, {}, nodePlatform)
  try {
    await prepareFrame(comp, {}, frames - 1, assets)
    const { canvas: still, ctx } = createFrameCanvas(comp, {})
    drawFrame(ctx, comp, {}, frames - 1, assets)
    return new Uint8Array(await still.encode('png'))
  } finally {
    await assets.dispose()
  }
}

/** Draws the scene for the verified reading into the project's `assets/` and returns it. */
export async function drawCountPicture(
  projectId: string,
  evidence: Pick<DocumentEvidence, 'documents' | 'reading'>,
  name: string,
  format?: Format | null,
): Promise<CountScene> {
  const scene = countScene(evidence, `assets/${name}.png`)
  if (!scene) throw new Error('the reading has no page or token count')
  const dir = projectFile(projectId, 'assets')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, `${name}.png`), await countStill(scene, format))
  return scene
}
