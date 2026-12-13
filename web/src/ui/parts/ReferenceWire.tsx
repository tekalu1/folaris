import type { Part } from '../../lib/reference-layout'
import { Icon } from './Icon'

function bounds(box: NonNullable<Part['visuals'][number]['box']>) {
  return { left: box.x + '%', top: box.y + '%', width: box.width + '%', height: box.height + '%' }
}

export function ReferenceWire({ part, empty }: { part: Part; empty: string }) {
  const { visuals, captions } = part
  return (
    <span className="relative block aspect-[9/16] w-full overflow-hidden rounded-xs bg-panel text-11">
      {visuals.map((v, i) => v.box &&
        <span key={i} title={v.description} style={bounds(v.box)}
          className="absolute grid place-items-center overflow-hidden rounded-xs bg-hover text-ink-3">
          <Icon name={v.kind === 'person' ? 'account' : 'image'} size="xs" />
        </span>)}
      {captions.map((c, i) => c.box &&
        <span key={i} style={{ ...bounds(c.box), fontFamily: c.font ?? undefined, color: c.color ?? undefined }}
          className="absolute grid place-items-center overflow-hidden rounded-xs bg-ink-3 text-center leading-tight text-panel">
          {c.text}
        </span>)}
      {![...visuals, ...captions].some(v => v.box) &&
        <span className="absolute inset-0 grid place-items-center text-center text-ink-3">{empty}</span>}
    </span>
  )
}
