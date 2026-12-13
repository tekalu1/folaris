import { forwardRef } from 'react'

const SIZE = {
  md: { name: 'text-28' },
  lg: { name: 'text-40' },
} as const

export const Brand = forwardRef<HTMLHeadingElement, { size?: keyof typeof SIZE }>(function Brand({ size = 'md' }, ref) {
  const s = SIZE[size]
  return (
    <h1 ref={ref} className="flex items-baseline gap-sp-2" translate="no">
      <span className={`font-display ${s.name} leading-none tracking-display text-ink italic`}>Folaris</span>
    </h1>
  )
})
