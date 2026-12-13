import { motion } from 'motion/react'
import { TINT } from './tint'
import { springOf } from './values'

type FillMeter = 'accent' | 'ok' | 'near' | 'full' | 'rank'

const METER_FILL: Record<FillMeter, string> = { accent: 'bg-accent', ok: 'bg-ink-2', near: 'bg-warn', full: 'bg-danger', rank: 'bg-ink-4' }

interface FillProps {
  share: number
  label: string
  onArt?: boolean
  cover?: boolean
  meter?: FillMeter
  thin?: boolean
  className?: string
}

function trackOf(onArt: boolean, meter: FillMeter | undefined, thin: boolean): string {
  if (meter === 'rank') return 'h-ring rounded-pill'
  if (meter) return `${thin ? 'h-prog' : 'h-bar'} rounded-pill bg-line`
  return onArt ? 'h-prog bg-kind-bg' : 'h-sp-0 rounded-pill bg-hover'
}

export function Fill({ share, label, onArt = false, cover = false, meter = 'accent', thin = false, className = '' }: FillProps) {
  const value = Math.min(Math.max(share, 0), 1)
  const usage = meter !== 'accent'
  const colour = METER_FILL[meter]
  const track = cover ? 'pointer-events-none absolute inset-0' : `relative block ${trackOf(onArt, usage ? meter : undefined, thin)}`
  return (
    <span
      role={usage ? 'meter' : 'progressbar'}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      className={`overflow-hidden ${track} ${className}`}
    >
      <motion.span
        className={`absolute inset-0 origin-left ${colour} ${usage ? TINT : ''} ${onArt || cover ? '' : 'rounded-pill'}`}
        initial={false}
        animate={{ scaleX: value }}
        transition={springOf('morph')}
      />
    </span>
  )
}
