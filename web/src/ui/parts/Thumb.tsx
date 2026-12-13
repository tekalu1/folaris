import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import { useBulgeHost } from './motion/Bulge'
import { Fill } from './motion/Fill'
import { Spin } from './motion/Spin'
import { MediaArt } from './MediaArt'

interface ThumbProps {
  children?: ReactNode
  src?: string
  video?: boolean
  tall?: boolean
  kind?: IconName
  kindLabel?: string
  duration?: string
  progress?: number
  progressLabel?: string
}

const ON_ART = 'absolute top-sp-2 z-2 bg-kind-bg text-on-art backdrop-blur-[var(--sz-blur)]'
const BADGE = `${ON_ART} right-sp-2 flex h-kind items-center gap-sp-1 rounded-pill pr-sp-2 pl-sp-1 text-11 tabular-nums`

function Art({ src, tall, video }: { src: string; tall: boolean; video: boolean }) {
  if (video) return <MediaArt src={src} video className="absolute inset-0 size-full object-cover" />
  return (
    <span className="absolute inset-0">
      {tall ? (
        <>
          <img src={src} alt="" loading="lazy" className="absolute inset-0 size-full scale-110 object-cover blur-[var(--sz-blur)] brightness-70" />
          <img src={src} alt="" loading="lazy" className="absolute top-1/2 left-1/2 aspect-[9/16] h-[86%] -translate-x-1/2 -translate-y-1/2 rounded-sm object-cover shadow-pin" />
        </>
      ) : (
        <img src={src} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />
      )}
    </span>
  )
}

export function Thumb({ children, src, video = false, tall = false, kind, kindLabel, duration, progress, progressLabel = '' }: ThumbProps) {
  const busy = progress !== undefined
  const bulge = useBulgeHost()
  return (
    <div
      ref={bulge}
      className="relative aspect-video w-full overflow-hidden rounded-md bg-raised [&>canvas]:absolute [&>canvas]:inset-0 [&>canvas]:size-full [&>img]:absolute [&>img]:inset-0 [&>img]:size-full [&>img]:object-cover"
    >
      {src ? <Art src={src} tall={tall} video={video} /> : null}
      {children}
      {kind ? (
        <span role={kindLabel ? 'img' : undefined} aria-label={kindLabel} className={`${ON_ART} left-sp-2 grid size-kind place-items-center rounded-sm`}>
          <Icon name={kind} size="xs" />
        </span>
      ) : null}
      {busy ? (
        <span className={BADGE}>
          <Spin>
            <Icon name="spinner" size="xs" />
          </Spin>
          {Math.round(progress)}%
        </span>
      ) : duration ? (
        <span className={BADGE}>{duration}</span>
      ) : null}
      {busy ? (
        <span className="absolute inset-x-0 bottom-0 z-2">
          <Fill share={progress / 100} label={progressLabel} onArt />
        </span>
      ) : null}
    </div>
  )
}
