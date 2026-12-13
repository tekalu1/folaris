import { Button } from './Button'
import { Knob } from './motion/Knob'

interface SwitchProps {
  on: boolean
  label: string
  onChange: (on: boolean) => void
  disabled?: boolean
}

export function Switch({ on, label, onChange, disabled }: SwitchProps) {
  return <Button icon="check" variant="switch" role="switch" checked={on} label={label} lead={<Knob on={on} />} disabled={disabled} onClick={() => onChange(!on)} />
}
