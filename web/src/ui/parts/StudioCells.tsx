import type { ReactNode } from 'react'

export function StudioCells({ seconds, compact, children }: { seconds: number; compact: boolean; children: ReactNode }) {
  return (
    <div
      style={compact ? { width: `calc(100% + ${Math.max(0, seconds - 20) * 15} * var(--sz-hair))` } : undefined}
      className={compact
        ? 'relative flex max-h-[calc(268*var(--sz-hair))] min-h-[calc(190*var(--sz-hair))] flex-none flex-col overflow-hidden bg-panel'
        : 'relative flex max-h-[calc(358*var(--sz-hair))] min-h-[calc(208*var(--sz-hair))] flex-none flex-col overflow-hidden rounded-lg bg-panel'}
    >
      {children}
    </div>
  )
}
