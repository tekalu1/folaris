import type { CaptionColor } from '@shared/types'
import { fileUrl, thumbUrl } from '../../../lib/api'
import type { SourceItem } from '../../../lib/sources'
import { clock } from '../../../lib/tracks'
import { CaptionText } from '../../parts/CaptionText'
import { MediaArt } from '../../parts/MediaArt'
import { captionLines, type EditorScene } from './common'

export function Preview({ projectId, scene, picked, caption, colors = [] }: { projectId: string; scene: EditorScene; picked: SourceItem | null; caption?: string; colors?: readonly CaptionColor[] }) {
  const pickedSrc = picked?.video ?? picked?.picture
  const sceneSrc = scene.file ? (scene.video ? fileUrl(projectId, scene.file) : thumbUrl(projectId, scene.file, 256)) : undefined
  const src = pickedSrc ?? sceneSrc
  const video = picked ? picked.video !== undefined : scene.video
  const lines = captionLines(caption ?? '')
  return (
    <div className="relative mx-auto aspect-[9/16] h-ed-pv-v flex-none overflow-hidden rounded-md bg-stage">
      <MediaArt src={src} video={video} className="absolute inset-0 size-full object-cover" />
      {lines.length > 0 ? (
        <span className="absolute inset-x-sp-2 bottom-[18%] flex flex-col items-center gap-sp-0 text-center">
          {lines.map((line, i) => (
            <CaptionText key={i} color={colors[i]}>
              {line}
            </CaptionText>
          ))}
        </span>
      ) : null}
      <span className="absolute bottom-sp-1 left-sp-1 rounded-xs bg-kind-bg px-sp-1 text-11 leading-snug text-on-art tabular-nums">
        {clock(scene.from)} – {clock(scene.to)}
      </span>
    </div>
  )
}
