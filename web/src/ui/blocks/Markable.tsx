import { createContext, useContext, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import type { MarkTarget } from '../../types'
import { sameSpot, useMarks, type MarkEntry } from '../../lib/marks'
import { Badge } from '../parts/Badge'
import type { MarkdownPiece } from '../parts/Markdown'

const MarkedContext = createContext<MarkEntry | null>(null)

interface MarkableProps {
  target: MarkTarget
  label: string
  children: ReactNode
  as?: 'div' | 'li' | MarkdownPiece['tag']
  className?: string
}

export function Markable({ target, label, children, as: Tag = 'div', className = '' }: MarkableProps) {
  const board = useMarks()
  const mine = board?.find((spot) => sameSpot(spot, target)) ?? null
  const marking = !!board?.marking

  const hold = (e: PointerEvent | MouseEvent) => {
    if (marking) e.preventDefault()
  }
  const place = (e: MouseEvent) => {
    if (!board || !marking) return
    if (e.target instanceof Element && e.target.closest('[data-mkable]') !== e.currentTarget) return
    e.preventDefault()
    e.stopPropagation()
    if (mine) board.focus(mine.n)
    else board.add(target, label)
  }

  let tint = ''
  if (mine) tint = 'bg-sel'
  else if (marking) tint = 'hover:bg-hover'

  return (
    <MarkedContext.Provider value={mine}>
      <Tag
        onPointerDownCapture={hold}
        onMouseDownCapture={hold}
        onClickCapture={place}
        data-mkable=""
        data-marked={mine ? mine.n : undefined}
        className={`${className} ${tint} ${marking ? 'cursor-crosshair [&_*]:cursor-crosshair' : ''}`}
      >
        {children}
      </Tag>
    </MarkedContext.Provider>
  )
}

export function MarkNo({ className = 'flex-none' }: { className?: string }) {
  const mine = useContext(MarkedContext)
  if (!mine) return null
  return (
    <span className={`inline-flex ${className}`}>
      <Badge>{mine.n}</Badge>
    </span>
  )
}
