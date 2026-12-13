import type { ReactElement } from 'react'

const ICONS = {
  search: <><circle cx="10.8" cy="10.8" r="6.3" /><path d="M15.6 15.6l4.6 4.6" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="M6.6 6.6l10.8 10.8M17.4 6.6L6.6 17.4" />,
  back: <path d="M19 12H5.5M11 6l-6 6 6 6" />,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></>,
  studio: <><rect x="3" y="4" width="18" height="11.5" rx="2.2" /><path d="M3.5 19.8h6.5M13 19.8h7.5" /><path d="M10.4 7.6v4.3l3.6-2.15z" /></>,
  short: <><rect x="7" y="2.8" width="10" height="18.4" rx="2.4" /><path d="M10.6 9.3v5.4l4.4-2.7z" /></>,
  export: <><path d="M12 14.5V3.8M7.6 8.2L12 3.8l4.4 4.4" /><path d="M4.5 13.5v4.8a1.8 1.8 0 0 0 1.8 1.8h11.4a1.8 1.8 0 0 0 1.8-1.8v-4.8" /></>,
  account: <><circle cx="12" cy="8.6" r="3.6" /><path d="M5 19.6c1.3-3.3 3.9-5 7-5s5.7 1.7 7 5" /></>,
  play: <path d="M8 5.6v12.8a.6.6 0 0 0 .9.5l10-6.4a.6.6 0 0 0 0-1L8.9 5.1a.6.6 0 0 0-.9.5z" />,
  pause: <path d="M8.5 5.5v13M15.5 5.5v13" />,
  pin: <><path d="M12 21.2s-6.6-5.7-6.6-11.2a6.6 6.6 0 0 1 13.2 0c0 5.5-6.6 11.2-6.6 11.2z" /><circle cx="12" cy="10" r="2.3" /></>,
  cube: <><path d="M12 2.8l7.8 4.5v9.4L12 21.2l-7.8-4.5V7.3z" /><path d="M4.4 7.4L12 11.8l7.6-4.4M12 11.8v9.2" /></>,
  flat: <path d="M8.2 5.2h12.3l-4.7 13.6H3.5z" />,
  chat: <path d="M6.6 4.4h10.8A2.6 2.6 0 0 1 20 7v7a2.6 2.6 0 0 1-2.6 2.6H11l-4.2 3.4v-3.4h-.2A2.6 2.6 0 0 1 4 14V7a2.6 2.6 0 0 1 2.6-2.6z" />,
  send: <path d="M12 19.2V5.2M6.2 11L12 5.2l5.8 5.8" />,
  trash: <path d="M4.5 6.8h15M9.6 6.8V5a1 1 0 0 1 1-1h2.8a1 1 0 0 1 1 1v1.8M6.6 6.8l.8 11.8a1.6 1.6 0 0 0 1.6 1.4h6a1.6 1.6 0 0 0 1.6-1.4l.8-11.8M10.2 10.6v5.6M13.8 10.6v5.6" />,
  check: <path d="M5 12.6l4.4 4.4L19 7.4" />,
  undo: <><path d="M8.6 13.8L4.4 9.6l4.2-4.2" /><path d="M4.6 9.6h9.6a5.4 5.4 0 0 1 0 10.8H11" /></>,
  redo: <><path d="M15.4 13.8l4.2-4.2-4.2-4.2" /><path d="M19.4 9.6H9.8a5.4 5.4 0 0 0 0 10.8H13" /></>,
  history: <><path d="M4.6 12a7.4 7.4 0 1 0 2.2-5.3" /><path d="M4.6 4.2v4.4H9" /><path d="M12 8.2V12l2.8 1.8" /></>,
  sparkle: <><path d="M14 6.6C14.5 11.6 16.4 13.5 21.4 14 16.4 14.5 14.5 16.4 14 21.4 13.5 16.4 11.6 14.5 6.6 14 11.6 13.5 13.5 11.6 14 6.6z" /><path d="M6.4 3C6.65 5.3 7.5 6.15 9.8 6.4 7.5 6.65 6.65 7.5 6.4 9.8 6.15 7.5 5.3 6.65 3 6.4 5.3 6.15 6.15 5.3 6.4 3z" /></>,
  caption: <><rect x="3" y="5" width="18" height="14" rx="2.6" /><path d="M6.8 12.6h4M13.6 12.6h3.6M6.8 15.6h6.6" /></>,
  image: <><rect x="3.4" y="4.4" width="17.2" height="15.2" rx="2.6" /><circle cx="9" cy="9.6" r="1.7" /><path d="M20.4 15.4l-5-5L5 19.4" /></>,
  audio: <path d="M4 10.2v3.6M8 7v10M12 4.4v15.2M16 8.2v7.6M20 10.4v3.2" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.5 1.5M17.1 17.1l1.5 1.5M5.4 18.6l1.5-1.5M17.1 6.9l1.5-1.5" /></>,
  moon: <path d="M19.6 14.6A7.8 7.8 0 0 1 9.4 4.4a7.8 7.8 0 1 0 10.2 10.2z" />,
  reduce: <><circle cx="15.2" cy="12" r="4.6" /><path d="M3 8.8h5.2M4.6 12H8M3 15.2h5.2" /></>,
  replay: <><path d="M4.6 12a7.4 7.4 0 1 0 2.2-5.3" /><path d="M4.6 4.2v4.4H9" /></>,
  grid: <><rect x="4" y="4" width="6.6" height="6.6" rx="1.6" /><rect x="13.4" y="4" width="6.6" height="6.6" rx="1.6" /><rect x="4" y="13.4" width="6.6" height="6.6" rx="1.6" /><rect x="13.4" y="13.4" width="6.6" height="6.6" rx="1.6" /></>,
  monitor: <><rect x="3" y="4.4" width="18" height="12.2" rx="2.2" /><path d="M9 20h6M12 16.6V20" /></>,
  phone: <><rect x="7" y="2.8" width="10" height="18.4" rx="2.6" /><path d="M11 18.2h2" /></>,
  chevron: <path d="M9.4 6l6 6-6 6" />,
  more: <path d="M6 12h.01M12 12h.01M18 12h.01" />,
  area: <path d="M4 9V5.6A1.6 1.6 0 0 1 5.6 4H9M15 4h3.4A1.6 1.6 0 0 1 20 5.6V9M20 15v3.4a1.6 1.6 0 0 1-1.6 1.6H15M9 20H5.6A1.6 1.6 0 0 1 4 18.4V15" />,
  arrow: <path d="M5 12h13.6M13.2 6.6l5.4 5.4-5.4 5.4" />,
  download: <path d="M12 4v10.8M7.6 10.4L12 14.8l4.4-4.4M5 19.6h14" />,
  clock: <><circle cx="12" cy="12" r="8.2" /><path d="M12 7.4V12l3 2.2" /></>,
  layout: <><rect x="3.4" y="4" width="17.2" height="16" rx="2.6" /><path d="M3.4 9.2h17.2M10 9.2V20" /></>,
  swatch: <><circle cx="8.2" cy="8.2" r="3.6" /><circle cx="15.8" cy="8.2" r="3.6" /><circle cx="8.2" cy="15.8" r="3.6" /><path d="M15.8 12.6v6.4M12.6 15.8H19" /></>,
  layers: <><path d="M12 4l8.4 4.4L12 12.8 3.6 8.4z" /><path d="M3.6 12.4l8.4 4.4 8.4-4.4M3.6 16.2L12 20.6l8.4-4.4" /></>,
  film: <><rect x="3.4" y="4.4" width="17.2" height="15.2" rx="2.2" /><path d="M7.6 4.4v15.2M16.4 4.4v15.2M3.4 9.2h4.2M3.4 14.8h4.2M16.4 9.2h4.2M16.4 14.8h4.2" /></>,
  playCircle: <><circle cx="12" cy="12" r="8.6" /><path d="M10.2 8.9v6.2a.4.4 0 0 0 .6.3l4.8-3.1a.4.4 0 0 0 0-.6l-4.8-3.1a.4.4 0 0 0-.6.3z" /></>,
  spinner: <path d="M12 3.8a8.2 8.2 0 1 1-8.2 8.2" />,
  script: <><path d="M14 3.6H7.6A1.6 1.6 0 0 0 6 5.2v13.6a1.6 1.6 0 0 0 1.6 1.6h8.8a1.6 1.6 0 0 0 1.6-1.6V7.6z" /><path d="M14 3.6v4h4M9.2 12h5.6M9.2 15.6h3.6" /></>,
  expand: <path d="M14.4 4H20v5.6M9.6 20H4v-5.6M20 4l-6.2 6.2M4 20l6.2-6.2" />,
  shrink: <path d="M19.6 4.4l-5.4 5.4M14.2 5v4.8H19M4.4 19.6l5.4-5.4M9.8 19v-4.8H5" />,
  auto: <path d="M4.6 6.4l5.8 5.6-5.8 5.6M12.6 6.4l5.8 5.6-5.8 5.6" />,
  gem: <><path d="M7.2 4.8h9.6l3.6 4.6L12 19.4 3.6 9.4z" /><path d="M3.6 9.4h16.8M9.6 4.8L8.2 9.4 12 19.4l3.8-10-1.4-4.6" /></>,
  pencil: <><path d="M4.6 19.4l.9-4L15.4 5.5a2 2 0 0 1 2.8 0l.3.3a2 2 0 0 1 0 2.8L8.6 18.5z" /><path d="M13.6 7.3l3.1 3.1" /></>,
  mic: <><rect x="9" y="3.4" width="6" height="10.6" rx="3" /><path d="M5.8 11.4a6.2 6.2 0 0 0 12.4 0M12 17.6v3" /></>,
  music: <><path d="M9 17.4V6l10-2.2v11.4" /><circle cx="6.6" cy="17.4" r="2.4" /><circle cx="16.6" cy="15.2" r="2.4" /></>,
  globe: <><circle cx="12" cy="12" r="8.4" /><path d="M3.8 12h16.4M12 3.6c2.2 2.4 3.3 5.2 3.3 8.4s-1.1 6-3.3 8.4c-2.2-2.4-3.3-5.2-3.3-8.4s1.1-6 3.3-8.4z" /></>,
  link: <><path d="M10.2 13.8a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 0 0-5.7-5.7l-1.1 1.1" /><path d="M13.8 10.2a4 4 0 0 0-5.7 0l-2.8 2.8a4 4 0 0 0 5.7 5.7l1.1-1.1" /></>,
  bulb: <><path d="M9.4 17.4h5.2M10 20.4h4" /><path d="M8.7 14.6a6 6 0 1 1 6.6 0c-.6.4-.9 1-.9 1.7v1.1H9.6v-1.1c0-.7-.3-1.3-.9-1.7z" /></>,
  clip: <path d="M19 11.6l-7 7a4.6 4.6 0 0 1-6.5-6.5l7.3-7.3a3 3 0 0 1 4.3 4.3l-7.2 7.2a1.4 1.4 0 0 1-2-2l6.5-6.5" />,
  file: <><path d="M14 3.6H7.6A1.6 1.6 0 0 0 6 5.2v13.6a1.6 1.6 0 0 0 1.6 1.6h8.8a1.6 1.6 0 0 0 1.6-1.6V7.6z" /><path d="M14 3.6v4h4" /></>,
  tag: <><path d="M3.8 12.4V5.4a1.6 1.6 0 0 1 1.6-1.6h7l7.8 7.8a1.6 1.6 0 0 1 0 2.3l-6.7 6.7a1.6 1.6 0 0 1-2.3 0z" /><circle cx="8.4" cy="8.4" r="1.4" /></>,
  youtube: <><rect x="2.8" y="5.4" width="18.4" height="13.2" rx="3.8" /><path d="M10.2 9.3v5.4l4.5-2.7z" /></>,
  hub: <><rect x="3.6" y="3.6" width="7" height="7" rx="1.6" /><circle cx="16.9" cy="7.1" r="3.5" /><rect x="3.6" y="13.4" width="7" height="7" rx="3.5" /><path d="M16.9 13.4l3.6 7h-7.2z" /></>,
  eye: <><path d="M2.8 12s3.4-6.2 9.2-6.2 9.2 6.2 9.2 6.2-3.4 6.2-9.2 6.2S2.8 12 2.8 12z" /><circle cx="12" cy="12" r="2.8" /></>,
  warn: <><path d="M12 4.5 3 19.5h18z" /><path d="M12 10v4.2M12 17.1v.2" /></>,
  refresh: <><path d="M19.2 12.6a7.3 7.3 0 0 1-12.6 4.6M4.8 11.4a7.3 7.3 0 0 1 12.6-4.6" /><path d="M17.8 3.6v3.4h-3.4M6.2 20.4V17h3.4" /></>,
  upload: <path d="M12 15.4V4.6M7.6 9L12 4.6 16.4 9M5 19.6h14" />,
  volume: <><path d="M4.4 9.4h3.2L12 5.6v12.8l-4.4-3.8H4.4z" /><path d="M15.4 9.2a4 4 0 0 1 0 5.6M18 6.8a7.4 7.4 0 0 1 0 10.4" /></>,
  info: <><circle cx="12" cy="12" r="8.4" /><path d="M12 11v5.2M12 7.8h.01" /></>,
  book: <path d="M12 6.6c-1.9-1.5-4.4-2.1-7.6-2v13.2c3.2-.1 5.7.5 7.6 2 1.9-1.5 4.4-2.1 7.6-2V4.6c-3.2-.1-5.7.5-7.6 2zM12 6.6v13.2" />,
  steps: <path d="M4 19.6h4.8v-5h4.8v-5h4.8V4.6" />,
  compare: <><rect x="3.6" y="5" width="7" height="14" rx="1.8" /><rect x="13.4" y="5" width="7" height="14" rx="1.8" /><path d="M6 15.4h2.2M15.8 15.4h2.2" /></>,
  rank: <path d="M4 19.6h16M6 19.6v-5.6h4v5.6M10 19.6V8.6h4v11M14 19.6v-8h4v8" />,
  cam: <><rect x="3" y="6.6" width="12.6" height="10.8" rx="2.2" /><path d="M15.6 10.6l5.4-3v8.8l-5.4-3z" /></>,
  speed: <><path d="M4.4 16.4a7.6 7.6 0 1 1 15.2 0" /><path d="M12 16.4l3.4-4.2" /></>,
  grip: <path d="M9 6.4h.01M15 6.4h.01M9 12h.01M15 12h.01M9 17.6h.01M15 17.6h.01" />,
  up: <path d="M12 19.2V5.4M6.6 10.8L12 5.4l5.4 5.4" />,
  down: <path d="M12 4.8v13.8M6.6 13.2l5.4 5.4 5.4-5.4" />,
  wand: <><path d="M4.6 19.4L15 9" /><path d="M13.4 7.4l3.2 3.2" /><path d="M18.4 3.6v3M16.9 5.1h3M19.6 11.4v2.4M18.4 12.6h2.4M9.6 3.6v2.4M8.4 4.8h2.4" /></>,
  leaf: <><path d="M5 19c0-8 4.6-13.4 14-14.2-.4 9.6-5.8 14.2-13.4 14.2" /><path d="M5 19c2.6-3.6 5.4-6.2 8.6-8" /></>,
  drop: <path d="M12 3.6s-5.8 6.6-5.8 10.6a5.8 5.8 0 0 0 11.6 0c0-4-5.8-10.6-5.8-10.6z" />,
  flame: <path d="M12 20.6a6 6 0 0 1-6-6c0-3.6 2.6-5.6 3.6-9 2.2 1.4 3 3.4 3 5 1-.6 1.8-1.8 2-3.2 2 1.8 3.4 4.4 3.4 7.2a6 6 0 0 1-6 6z" />,
  heart: <path d="M12 19.4s-7.4-4.4-7.4-9.6a4 4 0 0 1 7.4-2.2 4 4 0 0 1 7.4 2.2c0 5.2-7.4 9.6-7.4 9.6z" />,
  star: <path d="M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.7L12 16.8l-5.1 2.7 1-5.7-4.1-4 5.7-.8z" />,
  question: <><circle cx="12" cy="12" r="8.4" /><path d="M9.6 9.6a2.4 2.4 0 1 1 3.4 2.2c-.6.3-1 .9-1 1.6v.6M12 16.8h.01" /></>,
  doc: <><path d="M14 3.6H7.6A1.6 1.6 0 0 0 6 5.2v13.6a1.6 1.6 0 0 0 1.6 1.6h8.8a1.6 1.6 0 0 0 1.6-1.6V7.6z" /><path d="M14 3.6v4h4M9.2 11.4h5.6M9.2 14.4h5.6M9.2 17.4h3.2" /></>,
  disk: <><path d="M4.4 13.4 6.6 6.4a1.8 1.8 0 0 1 1.7-1.3h7.4a1.8 1.8 0 0 1 1.7 1.3l2.2 7" /><rect x="3.6" y="13.4" width="16.8" height="6.2" rx="2" /><path d="M7.4 16.5h.01M10.4 16.5h.01" /></>,
  minus: <path d="M6.6 12h10.8" />,
  type: <path d="M5.6 7.4V5.6h12.8v1.8M12 5.8v12.8M9 18.6h6" />,
} satisfies Record<string, ReactElement>

export type IconName = keyof typeof ICONS

export const ICON_NAMES = Object.keys(ICONS) as IconName[]

const SIZE = {
  '2xs': 'size-sp-3',
  xs: 'size-icon-xs',
  sm: 'size-icon-sm',
  md: 'size-icon',
  lg: 'size-icon-lg',
} as const

type IconSize = keyof typeof SIZE

interface IconProps {
  name: IconName
  size?: IconSize
  className?: string
}

export function Icon({ name, size = 'md', className = '' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ strokeWidth: 'var(--icon-stroke)' }}
      className={`block flex-none ${SIZE[size]} ${className}`}
    >
      {ICONS[name]}
    </svg>
  )
}
