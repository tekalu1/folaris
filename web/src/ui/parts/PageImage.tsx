import { useState } from 'react'
import { Icon } from './Icon'
import { Pressable } from './motion/Pressable'

interface PageImageProps {
  src: string
  label: string
  onOpen: () => void
  className?: string
}

export function PageImage({ src, label, onOpen, className = '' }: PageImageProps) {
  const [broken, setBroken] = useState<string | null>(null)
  return (
    <Pressable
      type="button"
      squeeze="chip"
      aria-label={label}
      onClick={onOpen}
      className={`block aspect-[17/22] flex-none cursor-zoom-in overflow-hidden rounded-md bg-well ${className}`}
    >
      {broken === src ? (
        <span className="grid size-full place-items-center text-ink-4">
          <Icon name="file" size="md" />
        </span>
      ) : (
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setBroken(src)} className="block size-full object-contain" />
      )}
    </Pressable>
  )
}
