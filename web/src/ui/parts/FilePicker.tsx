import { useRef, type ReactNode } from 'react'
import { Button } from './Button'
import type { IconName } from './Icon'

interface FilePickerProps {
  label: string
  onPick: (files: File[]) => void
  disabled?: boolean
  icon?: IconName
  children?: ReactNode
  accept?: string
  multiple?: boolean
}

export function FilePicker({ label, onPick, disabled, icon = 'clip', children, accept, multiple = true }: FilePickerProps) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button icon={icon} size="sm" label={label} disabled={disabled} onClick={() => input.current?.click()}>
        {children}
      </Button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length > 0) onPick(files)
        }}
      />
    </>
  )
}
