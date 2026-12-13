import type { ReactNode } from 'react'
import { CAPTION_COLORS } from '@shared/style'
import type { CaptionColor } from '@shared/types'
import { TINT } from './motion/tint'

export function CaptionText({ color = 'white', children }: { color?: CaptionColor; children: ReactNode }) {
  return (
    <span style={{ color: CAPTION_COLORS[color] }} className={`max-w-full rounded-xs bg-cap-bg px-sp-1 text-12 leading-snug font-bold break-words ${TINT}`}>
      {children}
    </span>
  )
}
