import { useState, type ReactNode } from 'react'

interface MediaArtProps {
  src?: string
  video?: boolean
  className?: string
  fallback?: ReactNode
}

export function MediaArt({ src, video = false, className, fallback = null }: MediaArtProps) {
  const [broken, setBroken] = useState<string | null>(null)
  if (!src || broken === src) return <>{fallback}</>
  if (video)
    return <video src={src} muted playsInline preload="metadata" aria-hidden="true" onError={() => setBroken(src)} className={className} />
  return <img src={src} alt="" draggable={false} onError={() => setBroken(src)} className={className} />
}