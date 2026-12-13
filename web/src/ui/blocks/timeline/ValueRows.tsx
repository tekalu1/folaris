import type { LineName } from '../../../lib/clip-lines'
import { useTranslation } from 'react-i18next'
import type { ClipKey } from '@shared/types'
import { Icon, type IconName } from '../../parts/Icon'
import { Grow } from '../../parts/motion/Grow'
import { Presence } from '../../parts/motion/Presence'
import { SeekArea } from '../../parts/Timeline'
import { ValueLine, type LineClip } from '../../parts/ValueLine'

// i18n-dynamic: studio.line.

export interface ValueRowData {
  name: LineName
  clips: LineClip[]
}

const VALUE_ICON: Partial<Record<LineName, IconName>> = { x: 'arrow', y: 'up', w: 'expand', opacity: 'eye', gainDb: 'volume', pan: 'arrow', rot: 'undo' }

const ROW = 'h-[calc(28*var(--sz-hair))]'

export function ValueRows({
  open,
  rows,
  compact,
  seek,
  onGrab,
  onLetGo,
  onKeys,
  onOpen,
}: {
  open: boolean
  rows: readonly ValueRowData[]
  compact: boolean
  seek: (frac: number) => void
  onGrab: () => void
  onLetGo: () => void
  onKeys: (rowKey: LineName, clipId: string, keys: ClipKey[]) => void
  onOpen: (clipId: string) => void
}) {
  const { t } = useTranslation()
  return (
    <Grow>
      <Presence show={open && rows.length > 0} kind="fade">
        {rows.map((row) => {
          const name = t(`studio.line.${row.name}`)
          return (
            <div key={row.name} className={`flex ${ROW}`}>
              {compact ? (
                <div className="flex w-tl-lab-ph flex-none items-center justify-end pr-sp-1 text-ink-3">
                  <span role="img" aria-label={name} className="grid size-icon-sm place-items-center">
                    <Icon name={VALUE_ICON[row.name] ?? 'sparkle'} size="xs" />
                  </span>
                </div>
              ) : (
                <div className="flex w-tl-lab flex-none items-center gap-sp-1 pr-sp-2 pl-sp-5 text-11 text-ink-3">
                  <span className="h-[1lh] min-w-0 flex-1 overflow-hidden [overflow-wrap:anywhere]">{name}</span>
                </div>
              )}
              <SeekArea onSeek={seek} onGrab={onGrab} onLetGo={onLetGo} panY className={`relative min-w-0 flex-1 rounded-sm ${compact ? 'mr-sp-3' : 'mr-sp-4'}`}>
                <ValueLine
                  name={row.name}
                  clips={row.clips}
                  title={name}
                  onKeys={(clipId, keys) => onKeys(row.name, clipId, keys)}
                  onOpen={onOpen}
                />
              </SeekArea>
            </div>
          )
        })}
      </Presence>
    </Grow>
  )
}
