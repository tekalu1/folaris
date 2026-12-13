import type { ChangeEvent } from 'react'

export function Range({
  label,
  value,
  min = 0,
  max = 100,
  step = 1,
  valueText,
  disabled = false,
  onChange,
  className = '',
}: {
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  valueText?: string
  disabled?: boolean
  onChange: (value: number) => void
  className?: string
}) {
  return (
    <input
      type="range"
      aria-label={label}
      aria-valuetext={valueText}
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(Number(e.target.value))}
      className={`min-w-0 flex-1 accent-accent disabled:opacity-40 ${className}`}
    />
  )
}
