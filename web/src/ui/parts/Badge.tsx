import type { ReactNode } from 'react'

interface BadgeProps {
  children: ReactNode
  tone?: 'ai'
  label?: string
}

export function Badge({ children, tone, label }: BadgeProps) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      className={`inline-grid h-badge min-w-badge flex-none place-items-center rounded-pill bg-btn-hi px-sp-1 text-11 leading-none font-semi tabular-nums ${tone === 'ai' ? 'text-ai' : 'text-ink-2'}`}
    >
      {children}
    </span>
  )
}

