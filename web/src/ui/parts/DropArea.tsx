import { useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from 'react'
import { TINT } from './motion/tint'

const TONE = {
  composer: ['bg-raised', 'bg-raised-2'],
  row: ['', 'bg-press'],
  pick: ['bg-hover text-ink-3', 'bg-press text-ink'],
} as const satisfies Record<string, readonly [string, string]>

type DropTone = keyof typeof TONE

interface DropAreaProps {
  onFiles: (files: File[]) => void
  onLinks?: (urls: string[]) => void
  tone: DropTone
  disabled?: boolean
  look?: 'drop'
  className?: string
  children: ReactNode
}

function filesOf(data: DataTransfer | null): File[] {
  return data ? [...data.files] : []
}

function carriesFiles(e: DragEvent): boolean {
  return [...e.dataTransfer.types].includes('Files')
}

function carriesLinks(e: DragEvent): boolean {
  return [...e.dataTransfer.types].includes('text/uri-list')
}

function linksOf(data: DataTransfer | null): string[] {
  if (!data) return []
  const text = data.getData('text/uri-list') || data.getData('text/plain')
  return text.split(/\s+/).filter((part) => /^https?:\/\/\S+$/i.test(part))
}

function typing(target: EventTarget): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
}

export function DropArea({ onFiles, onLinks, tone, disabled, look, className = '', children }: DropAreaProps) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const [rest, active] = TONE[tone]
  const takes = (e: DragEvent) => carriesFiles(e) || (Boolean(onLinks) && carriesLinks(e))

  const leave = () => {
    depth.current = 0
    setOver(false)
  }

  return (
    <div
      className={`${over || look === 'drop' ? active : rest} ${TINT} ${className}`}
      onDragEnter={(e) => {
        if (disabled || !takes(e)) return
        e.preventDefault()
        depth.current += 1
        setOver(true)
      }}
      onDragOver={(e) => {
        if (disabled || !takes(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      }}
      onDrop={(e) => {
        if (disabled || !takes(e)) return
        e.preventDefault()
        leave()
        const files = filesOf(e.dataTransfer)
        if (files.length > 0) onFiles(files)
        else if (onLinks) {
          const links = linksOf(e.dataTransfer)
          if (links.length > 0) onLinks(links)
        }
      }}
      onPaste={(e: ClipboardEvent) => {
        if (disabled) return
        const files = filesOf(e.clipboardData)
        if (files.length > 0) {
          e.preventDefault()
          onFiles(files)
          return
        }
        if (!onLinks || typing(e.target)) return
        const links = linksOf(e.clipboardData)
        if (links.length === 0) return
        e.preventDefault()
        onLinks(links)
      }}
    >
      {children}
    </div>
  )
}
