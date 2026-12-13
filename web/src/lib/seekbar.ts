export interface SeekbarPiece {
  from: number
  to: number
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

function usableWidth(width: number, gap: number, count: number): number {
  return Math.max(0, width - Math.max(0, count - 1) * gap)
}

export function seekbarIndexAt(pieces: readonly SeekbarPiece[], frame: number): number {
  if (pieces.length <= 1) return 0
  for (let i = 0; i < pieces.length; i++) if (frame < pieces[i].to) return Math.max(0, i)
  return pieces.length - 1
}

export function seekbarXAtFrame(pieces: readonly SeekbarPiece[], total: number, width: number, gap: number, frame: number): number {
  if (total <= 0 || width <= 0 || pieces.length === 0) return 0
  const share = clamp(frame, 0, total) / total
  return usableWidth(width, gap, pieces.length) * share + seekbarIndexAt(pieces, frame) * gap
}

export function frameAtSeekbarX(pieces: readonly SeekbarPiece[], total: number, width: number, gap: number, x: number): number {
  if (total <= 0) return 0
  if (width <= 0 || pieces.length === 0) return clamp((x / Math.max(1, width)) * total, 0, total)
  const usable = usableWidth(width, gap, pieces.length)
  if (usable <= 0) return clamp((x / Math.max(1, width)) * total, 0, total)
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i]
    const start = usable * (piece.from / total) + i * gap
    const end = usable * (piece.to / total) + i * gap
    if (x < start) return clamp(piece.from, 0, total)
    if (x <= end) {
      const span = Math.max(1e-9, end - start)
      return clamp(piece.from + ((x - start) / span) * (piece.to - piece.from), 0, total)
    }
  }
  return total
}
