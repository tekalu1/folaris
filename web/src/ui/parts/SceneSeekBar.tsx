import { useEffect, useRef, useState, type FocusEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Playhead } from '../../lib/playhead'
import { usePlayhead } from '../../lib/playhead'
import { frameAtSeekbarX, seekbarXAtFrame, type SeekbarPiece } from '../../lib/seekbar'
import { clock } from '../../lib/tracks'
import { Presence } from './motion/Presence'
import { tokenPx } from './motion/values'
import { Scrub, SeekArea } from './Timeline'

interface SceneSeekBarProps {
  pieces: readonly SeekbarPiece[]
  total: number
  fps: number
  playhead: Playhead
  compact: boolean
  onSeek: (frame: number) => void
  onGrab: () => void
  onLetGo: () => void
  className?: string
}

export function SceneSeekBar({ pieces, total, fps, playhead, compact, onSeek, onGrab, onLetGo, className = '' }: SceneSeekBarProps) {
  const { t } = useTranslation()
  const frame = usePlayhead(playhead, (p) => p.frame)
  const groove = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const [dragging, setDragging] = useState(false)
  const shown = compact || hover || focus || dragging
  const thick = compact || hover || dragging
  const gap = tokenPx('sp-0')

  useEffect(() => {
    const el = groove.current
    if (!el) return
    const fit = () => setWidth(el.clientWidth)
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const clampFrame = (v: number) => Math.min(Math.max(0, total - 1), Math.round(v))
  const seekLinear = (frac: number) => {
    if (total > 0) onSeek(clampFrame(frac * total))
  }
  const seekPointer = (frac: number) => {
    if (total <= 0) return
    const x = frac * width
    onSeek(clampFrame(frameAtSeekbarX(pieces, total, width, gap, x)))
  }
  const grab = () => {
    setDragging(true)
    onGrab()
  }
  const release = () => {
    setDragging(false)
    onLetGo()
  }
  const blur = (e: FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget
    if (!(next instanceof Node) || !e.currentTarget.contains(next)) setFocus(false)
  }

  const seconds = total / fps
  const now = frame / fps
  const knobX = seekbarXAtFrame(pieces, total, width, gap, frame)

  return (
    <div className={`w-full ${compact ? 'h-btn-sm' : 'h-sp-4'} ${className}`} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} onFocusCapture={() => setFocus(true)} onBlurCapture={blur}>
      <SeekArea onSeek={seekPointer} onGrab={grab} onLetGo={release} className="h-full w-full">
        <Scrub label={t('studio.seek')} now={now} total={seconds} valueText={t('studio.seekValue', { now: clock(now), total: clock(seconds) })} onSeek={seekLinear} className="flex h-full w-full cursor-ew-resize items-center rounded-xs">
          <div ref={groove} aria-hidden="true" className={`flex w-full gap-sp-0 ${thick ? 'h-bar' : 'h-prog'}`}>
            {pieces.map((piece, i) => {
              const length = Math.max(0, piece.to - piece.from)
              const share = length > 0 ? Math.min(1, Math.max(0, (frame - piece.from) / length)) : 0
              return (
                <span key={`${piece.from}-${piece.to}-${i}`} className="relative block h-full min-w-0 overflow-hidden rounded-pill bg-line-2" style={{ flexGrow: length, flexBasis: 0 }}>
                  {share > 0 ? <span className="absolute inset-0 origin-left bg-accent" style={{ transform: `scaleX(${share})` }} /> : null}
                </span>
              )
            })}
          </div>
          <div aria-hidden="true" className="pointer-events-none absolute top-1/2 left-0" style={{ left: knobX }}>
            <Presence show={shown} kind="pop" className="-mt-[calc(var(--sz-knob)/2)] -ml-[calc(var(--sz-knob)/2)]">
              <span className="block size-knob rounded-pill bg-ink" />
            </Presence>
          </div>
        </Scrub>
      </SeekArea>
    </div>
  )
}
