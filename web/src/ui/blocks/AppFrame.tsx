import type { ReactNode } from 'react'

interface AppFrameProps {
  head: ReactNode
  children: ReactNode
  scroll?: boolean
}

export function AppFrame({ head, children, scroll = false }: AppFrameProps) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg">
      {head}
      <div className={scroll ? 'relative min-h-0 flex-1 overflow-y-auto' : 'flex min-h-0 flex-1 flex-col'}>{children}</div>
    </div>
  )
}
