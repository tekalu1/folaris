import { forwardRef, type AriaRole, type KeyboardEventHandler, type MouseEventHandler, type PointerEventHandler, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import { Indicator } from './motion/Indicator'
import { Pressable } from './motion/Pressable'
import { useTooltip } from './Tooltip'

type ButtonTone = 'plain' | 'primary' | 'ghost' | 'accent' | 'mark' | 'ai' | 'art'
type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonProps {
  icon: IconName
  label?: string
  children?: ReactNode
  kbd?: string
  tip?: string
  tone?: ButtonTone
  size?: ButtonSize
  pressed?: boolean
  look?: 'hover' | 'press'
  iconTone?: 'ai'
  variant?: 'button' | 'segment' | 'tag' | 'menu' | 'tile' | 'grip' | 'step' | 'badge' | 'switch' | 'line' | 'key'
  round?: boolean
  checked?: boolean
  indicator?: string
  stretch?: boolean
  lead?: ReactNode
  popup?: 'menu' | 'dialog'
  expanded?: boolean
  controls?: string
  disabled?: boolean
  blocked?: string
  trail?: ReactNode
  below?: ReactNode
  onClick?: MouseEventHandler<HTMLButtonElement>
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>
  onPointerDown?: PointerEventHandler<HTMLButtonElement>
  role?: AriaRole
  tabIndex?: number
  type?: 'button' | 'submit'
  className?: string
}

type StateColour = readonly [live: string, still: string]
const HOVER_LIFT: StateColour = ['enabled:hover:bg-hover enabled:hover:text-ink', 'bg-hover text-ink']
const HOVER_BTN: StateColour = ['enabled:hover:bg-btn-hi enabled:hover:text-ink', 'bg-btn-hi text-ink']
const HOVER_BTN_AI: StateColour = ['enabled:hover:bg-btn-hi', 'bg-btn-hi']
const HOVER_INK: StateColour = ['enabled:hover:text-ink', 'text-ink']
const HOVER_ACCENT: StateColour = ['enabled:hover:bg-accent enabled:hover:text-on-accent', 'bg-accent text-on-accent']
const HOVER_CAP: StateColour = ['enabled:hover:bg-cap-bg', 'bg-cap-bg']
const PRESS: StateColour = ['enabled:active:bg-press', 'bg-press']
const HOVER_ART: StateColour = ['enabled:hover:bg-cap-bg', 'bg-cap-bg']

type Kind = 'icon' | 'text' | 'segment' | 'tag' | 'menu' | 'tile' | 'grip' | 'step' | 'badge' | 'switch' | 'line' | 'key'

interface Paint {
  rest: string
  hover?: StateColour
  press?: StateColour
  disabled?: string
}

function paintOf(p: { variant: Kind; tone: ButtonTone; pressed: boolean; checked: boolean }): Paint {
  const { variant, tone, pressed, checked } = p
  if (variant === 'segment') {
    return checked ? { rest: 'text-ink', disabled: 'disabled:opacity-40' } : { rest: 'text-ink-3', hover: HOVER_LIFT, disabled: 'disabled:opacity-40' }
  }
  if (variant === 'step') return checked ? { rest: 'text-ink' } : { rest: 'text-ink-3', hover: HOVER_INK }
  if (variant === 'tag') {
    if (pressed) return { rest: 'bg-pri text-on-pri' }
    return tone === 'ai' ? { rest: 'bg-btn text-ai', hover: HOVER_BTN_AI, disabled: 'disabled:opacity-40' } : { rest: 'bg-btn text-ink-2', hover: HOVER_BTN, disabled: 'disabled:opacity-40' }
  }
  if (variant === 'menu') return { rest: 'text-ink-2 focus-visible:bg-hover focus-visible:text-ink', hover: HOVER_LIFT, disabled: 'disabled:opacity-36' }
  if (variant === 'tile') return { rest: 'text-ink-2', hover: HOVER_LIFT, disabled: 'disabled:opacity-36' }
  if (variant === 'line') return { rest: 'text-ink', hover: HOVER_LIFT, disabled: 'disabled:opacity-40' }
  if (variant === 'grip') return { rest: 'text-ink-4' }
  if (variant === 'key') return { rest: 'text-ink-2', disabled: 'disabled:opacity-40' }
  if (variant === 'switch') return { rest: '', disabled: 'disabled:opacity-40' }
  if (variant === 'badge') {
    if (tone === 'ghost') return { rest: 'text-ink-3', hover: HOVER_LIFT, disabled: 'disabled:opacity-36' }
    return tone === 'mark'
      ? { rest: 'bg-raised-2 text-ink shadow-[0_0_0_var(--sz-ring)_var(--c-panel)]', hover: HOVER_BTN }
      : { rest: 'bg-kind-bg text-on-art backdrop-blur-[var(--sz-blur)]', hover: HOVER_CAP }
  }
  if (variant === 'icon') {
    if (tone === 'accent') return { rest: 'bg-pri text-on-pri', hover: HOVER_ACCENT, disabled: 'disabled:bg-raised-2 disabled:text-ink-3' }
    if (tone === 'art') return { rest: 'bg-kind-bg text-on-art backdrop-blur-[var(--sz-blur)]', hover: HOVER_ART, disabled: 'disabled:opacity-36' }
    if (pressed) return tone === 'mark' ? { rest: 'bg-accent text-on-accent' } : { rest: 'bg-sel text-ink', disabled: 'disabled:opacity-36' }
    return { rest: 'text-ink-2', hover: HOVER_LIFT, press: PRESS, disabled: 'disabled:opacity-36' }
  }
  if (tone === 'primary') return { rest: 'bg-pri text-on-pri', hover: HOVER_ACCENT, disabled: 'disabled:bg-raised-2 disabled:text-ink-3' }
  if (tone === 'ghost') return { rest: 'text-ink-2', hover: HOVER_LIFT, disabled: 'disabled:opacity-40' }
  return { rest: 'bg-btn text-ink-2', hover: HOVER_BTN, press: PRESS, disabled: 'disabled:opacity-40' }
}

const ICON_SHAPE: Record<ButtonSize, string> = { sm: 'size-btn-sm', md: 'size-btn', lg: 'size-btn-lg' }
const ICON_ROUND: Record<ButtonSize, string> = { sm: 'rounded-sm', md: 'rounded-md', lg: 'rounded-md' }
const TEXT_SHAPE: Record<ButtonSize, string> = {
  sm: 'h-btn-sm gap-sp-1 rounded-sm pr-sp-3 pl-sp-2 text-12',
  md: 'h-btn gap-sp-2 rounded-md pr-sp-4 pl-sp-3 text-13',
  lg: 'h-btn-lg gap-sp-2 rounded-md pr-sp-5 pl-sp-4 text-14',
}
const SEGMENT_SHAPE = { text: 'h-btn-sm min-w-btn-sm gap-sp-1 pr-sp-3 pl-sp-2', icon: 'size-btn-sm', textLg: 'h-btn min-w-btn gap-sp-1 pr-sp-3 pl-sp-2', iconLg: 'size-btn' }
const SEGMENT_FILL = 'h-btn-sm min-w-0 flex-auto px-sp-1 text-12'
const MENU_SHAPE = 'flex w-full flex-none items-center gap-sp-2 rounded-sm h-btn pr-sp-3 pl-sp-2 text-left text-13 whitespace-nowrap'
const MENU_SHAPE_BELOW = 'flex w-full flex-none flex-wrap items-center gap-x-sp-2 gap-y-sp-2 rounded-sm py-sp-3 pr-sp-3 pl-sp-2 text-left text-13 whitespace-nowrap'
const MENU_BELOW = 'ml-[calc(var(--sz-icon-sm)+var(--sp-2))] basis-[calc(100%-var(--sz-icon-sm)-var(--sp-2))]'
const BLOCKED_SOLID = 'bg-raised-2 text-ink-3 cursor-default'
const BLOCKED_FAINT = 'opacity-36 cursor-default'
const TILE_SHAPE = 'flex flex-none flex-col items-center justify-center gap-sp-2 rounded-md w-tile-w h-tile-h text-13 font-med'
const STEP_SHAPE: Record<ButtonSize, string> = {
  sm: 'inline-flex flex-none items-center gap-sp-1 rounded-pill h-btn-sm px-sp-2 text-13 font-med whitespace-nowrap',
  md: 'inline-flex flex-none items-center gap-sp-1 rounded-pill h-btn-sm pr-sp-3 pl-sp-2 text-13 font-med whitespace-nowrap',
  lg: 'inline-flex flex-none items-center gap-sp-1 rounded-pill h-btn-sm pr-sp-3 pl-sp-2 text-13 font-med whitespace-nowrap',
}
const LINE_SHAPE = 'col-span-full grid grid-cols-subgrid items-center min-h-btn-sm rounded-sm px-sp-2 py-sp-0 text-left text-13'
const GRIP_SHAPE = 'group grid w-full flex-none place-items-center h-sp-5 cursor-grab touch-none select-none focus-visible:outline-none'
const BADGE_SHAPE = 'inline-grid h-badge min-w-badge flex-none place-items-center rounded-xs px-sp-0 text-11 font-med tabular-nums leading-none'

const KEY_SHAPE = 'group/key grid size-btn-sm flex-none cursor-grab touch-none place-items-center rounded-sm active:cursor-grabbing focus-visible:outline-none'
const keyMark = (filled: boolean) => (
  <span
    aria-hidden="true"
    className={`size-knob rotate-45 ${filled ? 'bg-ink-2' : 'bg-well'} shadow-[inset_0_0_0_var(--sz-ring)_var(--c-ink-2)] group-hover/key:shadow-[inset_0_0_0_var(--sz-ring)_var(--c-accent)] group-focus-visible/key:shadow-[inset_0_0_0_var(--sz-ring)_var(--c-accent)]`}
  />
)
const GRIP_BAR =<span aria-hidden="true" className="block h-grip-h w-grip-w rounded-pill bg-ink-4 group-focus-visible:shadow-[0_0_0_var(--sz-ring)_var(--c-focus)]" />

function iconSizeOf(kind: Kind, size: ButtonSize): '2xs' | 'xs' | 'sm' | 'md' | 'lg' {
  if (kind === 'icon') return size === 'lg' ? 'lg' : 'md'
  if (kind === 'badge') return '2xs'
  if (kind === 'tile') return 'lg'
  return kind === 'tag' || kind === 'line' ? 'xs' : 'sm'
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    icon,
    label,
    children,
    kbd,
    tip,
    tone = 'plain',
    size = 'md',
    pressed,
    look,
    iconTone,
    variant = 'button',
    round = false,
    checked = false,
    indicator,
    stretch = false,
    lead,
    popup,
    expanded,
    controls,
    disabled,
    blocked,
    trail,
    below,
    onClick,
    onKeyDown,
    onPointerDown,
    role,
    tabIndex,
    type = 'button',
    className = '',
  },
  ref,
) {
  const hasText = children !== undefined && children !== null && children !== false && children !== ''
  const kind: Kind = variant === 'button' ? (hasText ? 'text' : 'icon') : variant
  const isBlocked = blocked !== undefined && !disabled
  const tipText = kind === 'grip' ? undefined : isBlocked ? blocked : hasText ? tip : label
  const { trigger, tip: tipNode, id: tipId, open } = useTooltip(tipText, isBlocked ? undefined : kbd)
  const live = paintOf({ variant: kind, tone, pressed: Boolean(pressed), checked })
  const paint: Paint = isBlocked ? { rest: tone === 'accent' || tone === 'primary' ? BLOCKED_SOLID : `${live.rest} ${BLOCKED_FAINT}` } : live
  const held = look ?? (expanded && tone !== 'accent' ? 'hover' : undefined)
  const still = held === 'hover' ? paint.hover : held === 'press' ? (paint.press ?? paint.hover) : undefined

  let shape: string
  if (kind === 'icon') shape = `inline-grid flex-none place-items-center ${ICON_SHAPE[size]} ${tone === 'accent' || round ? 'rounded-pill' : ICON_ROUND[size]}`
  else if (kind === 'text') shape = `inline-flex max-w-full flex-none items-center font-med whitespace-nowrap ${TEXT_SHAPE[size]}`
  else if (kind === 'segment') {
    const lg = size === 'lg'
    const fit = size === 'sm' ? SEGMENT_FILL : `${stretch ? 'min-w-0 flex-1' : 'flex-none'} text-13 ${hasText ? (lg ? SEGMENT_SHAPE.textLg : SEGMENT_SHAPE.text) : lg ? SEGMENT_SHAPE.iconLg : SEGMENT_SHAPE.icon}`
    shape = `inline-flex items-center justify-center rounded-sm font-med whitespace-nowrap ${fit}`
  } else if (kind === 'menu') shape = below ? MENU_SHAPE_BELOW : MENU_SHAPE
  else if (kind === 'tile') shape = TILE_SHAPE
  else if (kind === 'grip') shape = GRIP_SHAPE
  else if (kind === 'step') shape = STEP_SHAPE[size]
  else if (kind === 'badge') shape = BADGE_SHAPE
  else if (kind === 'switch') shape = 'inline-flex flex-none rounded-pill'
  else if (kind === 'line') shape = LINE_SHAPE
  else if (kind === 'key') shape = KEY_SHAPE
  else shape = 'inline-flex flex-none items-center gap-sp-1 rounded-pill h-pill pr-sp-3 pl-sp-2 text-12 font-med whitespace-nowrap'

  const colour = (held ? [paint.rest, still?.[1], paint.disabled] : [paint.rest, paint.hover?.[0], paint.press?.[0], paint.disabled]).filter(Boolean).join(' ')

  const iconTint = iconTone === 'ai' ? 'text-ai' : kind === 'menu' || kind === 'line' ? 'text-ink-3' : ''
  const iconNode = kind === 'grip' ? GRIP_BAR : kind === 'key' ? keyMark(Boolean(pressed)) :kind === 'segment' && size === 'sm' ? null : (lead ?? <Icon name={icon} size={iconSizeOf(kind, size)} className={iconTint} />)
  const tab = variant === 'segment' && role === 'tab'

  return (
    <>
      <Pressable
        ref={(el) => {
          trigger.ref(el)
          if (typeof ref === 'function') ref(el)
          else if (ref) ref.current = el
        }}
        type={type}
        paint="class"
        squeeze={isBlocked || kind === 'menu' || kind === 'grip' || kind === 'line' || kind === 'key' ? 'none' : kind === 'tag' || kind === 'badge' || kind === 'switch' ? 'chip' : 'button'}
        className={`${shape} ${colour} ${className}`}
        aria-label={hasText ? undefined : label}
        aria-disabled={isBlocked ? true : undefined}
        aria-pressed={pressed === undefined || variant === 'segment' ? undefined : pressed}
        aria-checked={(variant === 'segment' && !tab) || variant === 'switch' ? checked : undefined}
        aria-selected={tab || role === 'option' ? checked : undefined}
        aria-current={variant === 'step' && checked ? 'step' : undefined}
        aria-keyshortcuts={kbd}
        aria-describedby={(hasText || isBlocked) && open ? tipId : undefined}
        aria-haspopup={popup}
        aria-expanded={expanded}
        aria-controls={controls}
        role={role}
        tabIndex={tabIndex}
        disabled={disabled}
        onClick={isBlocked ? undefined : onClick}
        onKeyDown={onKeyDown}
        onPointerEnter={trigger.onPointerEnter}
        onPointerLeave={trigger.onPointerLeave}
        onPointerDown={(e) => {
          trigger.onPointerDown()
          onPointerDown?.(e)
        }}
        onFocus={trigger.onFocus}
        onBlur={trigger.onBlur}
      >
        {variant === 'segment' && checked && indicator ? <Indicator group={indicator} className="bg-ind" /> : null}
        {variant === 'step' && checked && indicator ? <Indicator group={indicator} radius="r-pill" className="bg-raised-2" /> : null}
        {iconNode}
        {hasText ? <span className={kind === 'text' || kind === 'menu' ? 'min-w-0 truncate' : kind === 'line' ? 'contents' : ''}>{children}</span> : null}
        {trail !== undefined ? <span className="ml-auto flex-none pl-sp-4 text-12 text-ink-3 tabular-nums">{trail}</span> : null}
        {below !== undefined ? <span className={`block ${MENU_BELOW}`}>{below}</span> : null}
      </Pressable>
      {tipNode}
    </>
  )
})
