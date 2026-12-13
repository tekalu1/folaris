import { useLayoutEffect, useRef, type ChangeEvent, type FocusEventHandler, type HTMLAttributes, type KeyboardEventHandler } from 'react'
import { Icon, type IconName } from './Icon'
import { TINT } from './motion/tint'

interface TextFieldProps {
  label: string
  labelShown?: boolean
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>
  placeholder?: string
  type?: 'text' | 'search' | 'url' | 'email' | 'password'
  name?: string
  autoComplete?: string
  required?: boolean
  minLength?: number
  onBlur?: FocusEventHandler<HTMLInputElement>
  disabled?: boolean
  inputMode?: HTMLAttributes<HTMLInputElement>['inputMode']
  maxLength?: number
  invalid?: boolean
  prefix?: string
  suffix?: string
  look?: 'focus'
  lead?: IconName
  bare?: boolean
  autoFocus?: boolean
  className?: string
}

const LINE = 'shadow-[inset_0_0_0_var(--sz-hair)_var(--c-line)]'
const FOCUS = 'bg-raised shadow-[inset_0_0_0_var(--sz-hair)_var(--c-focus)]'
const LIVE = `bg-field ${LINE} focus:bg-raised focus:shadow-[inset_0_0_0_var(--sz-hair)_var(--c-focus)]`
const BARE_FIELD = 'h-btn-sm -ml-sp-2 px-sp-2 bg-transparent hover:bg-hover focus:bg-field'
const LEAD_ROOM = 'w-full pl-[calc(var(--sp-3)+var(--sz-icon)+var(--sp-2))] [&::-webkit-search-cancel-button]:hidden'
const PREFIX_ROOM = 'w-full pl-sp-5'
const SUFFIX_ROOM = 'w-full pr-sp-6'

export function TextField({
  label,
  labelShown = false,
  value,
  defaultValue,
  onChange,
  onKeyDown,
  placeholder,
  type = 'text',
  name,
  autoComplete,
  required,
  minLength,
  onBlur,
  disabled,
  inputMode,
  maxLength,
  invalid = false,
  prefix,
  suffix,
  look,
  lead,
  bare = false,
  autoFocus,
  className = '',
}: TextFieldProps) {
  const state = bare ? BARE_FIELD : `h-btn px-sp-3 ${look === 'focus' ? FOCUS : LIVE}`
  const wrapped = Boolean(lead || prefix || suffix)
  const room = lead ? LEAD_ROOM : `${prefix ? PREFIX_ROOM : ''} ${suffix ? SUFFIX_ROOM : ''}`
  const field = (
    <input
      type={type}
      name={name}
      aria-label={labelShown ? undefined : label}
      autoComplete={autoComplete}
      required={required}
      minLength={minLength}
      value={value}
      defaultValue={defaultValue}
      placeholder={placeholder}
      onChange={onChange ? (e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value) : undefined}
      readOnly={value !== undefined && !onChange}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      disabled={disabled}
      inputMode={inputMode}
      maxLength={maxLength}
      aria-invalid={invalid || undefined}
      spellCheck={type === 'password' || type === 'url' || type === 'email' ? false : undefined}
      autoFocus={autoFocus}
      className={`min-w-0 rounded-md text-13 outline-none placeholder:text-ink-3 focus-visible:outline-none disabled:text-ink-3 ${invalid ? 'text-danger' : 'text-ink'} ${state} ${TINT} ${wrapped ? room : labelShown ? '' : className}`}
    />
  )
  if (labelShown) {
    return (
      <label className={`flex min-w-0 flex-col gap-sp-1 ${className}`}>
        <span className="text-12 font-med text-ink-3">{label}</span>
        {field}
      </label>
    )
  }
  if (!wrapped) return field
  return (
    <span className={`relative flex min-w-0 items-center ${className}`}>
      {lead ? <Icon name={lead} size="sm" className="pointer-events-none absolute left-sp-3 text-ink-3" /> : null}
      {prefix ? <span aria-hidden="true" className="pointer-events-none absolute left-sp-3 text-13 text-ink-3">{prefix}</span> : null}
      {field}
      {suffix ? <span aria-hidden="true" className="pointer-events-none absolute right-sp-3 text-12 text-ink-3">{suffix}</span> : null}
    </span>
  )
}

interface TextAreaProps {
  label: string
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  onKeyDown?: KeyboardEventHandler<HTMLTextAreaElement>
  placeholder?: string
  rows?: number
  look?: 'focus'
  bare?: boolean
  disabled?: boolean
  className?: string
}

const BARE_AREA = 'max-h-[calc(var(--sz-ta-min)*3)] min-h-ta-min bg-transparent p-sp-2 text-14 leading-body disabled:text-ink-3'

export function TextArea({ label, value, defaultValue, onChange, onKeyDown, placeholder, rows = 3, look, bare = false, disabled, className = '' }: TextAreaProps) {
  const box = useRef<HTMLTextAreaElement | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!bare || !el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [bare, value])
  const shape = bare ? BARE_AREA : `rounded-md px-sp-3 py-sp-2 text-13 leading-snug ${look === 'focus' ? FOCUS : LIVE} ${TINT}`
  return (
    <textarea
      ref={box}
      aria-label={label}
      value={value}
      defaultValue={defaultValue}
      placeholder={placeholder}
      rows={bare ? 1 : rows}
      disabled={disabled}
      onChange={onChange ? (e: ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value) : undefined}
      readOnly={value !== undefined && !onChange}
      onKeyDown={onKeyDown}
      className={`block w-full min-w-0 resize-none text-ink outline-none placeholder:text-ink-3 focus-visible:outline-none ${shape} ${className}`}
    />
  )
}
