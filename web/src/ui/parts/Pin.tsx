import { Presence } from './motion/Presence'

interface PinProps {
  n: number
  x: string
  y: string
  drop?: boolean
}

export function Pin({ n, x, y, drop = false }: PinProps) {
  return (
    <span className="absolute z-3 size-0" style={{ left: x, top: y }}>
      <Presence show appear={drop} kind="pop" from="up" className="absolute top-[calc(var(--sz-pin)*-1.18)] left-[calc(var(--sz-pin)/-2)] size-pin origin-[50%_118%]">
        <span aria-hidden="true" className="absolute inset-0 -rotate-45 rounded-pill rounded-bl-0 bg-on-art shadow-pin" />
        <b className="absolute inset-0 grid place-items-center text-12 font-semi tabular-nums text-art-ink">{n}</b>
      </Presence>
    </span>
  )
}

interface MarkAreaProps {
  x: string
  y: string
  w: string
  h: string
}

export function MarkArea({ x, y, w, h }: MarkAreaProps) {
  return (
    <i
      aria-hidden="true"
      className="absolute rounded-sm shadow-[inset_0_0_0_var(--sz-line)_var(--c-accent),0_0_0_var(--sz-hair)_var(--art-shade)]"
      style={{ left: x, top: y, width: w, height: h }}
    />
  )
}

export function ThumbArea({ x, y, w, h }: MarkAreaProps) {
  return (
    <i
      aria-hidden="true"
      className="absolute rounded-xs shadow-[inset_0_0_0_var(--sz-ring)_var(--c-on-art),inset_0_0_0_calc(var(--sz-ring)+var(--sz-hair))_var(--art-ink)]"
      style={{ left: x, top: y, width: w, height: h }}
    />
  )
}

export function ThumbPin({ n, x, y }: { n: number; x: string; y: string }) {
  return (
    <b
      aria-hidden="true"
      className="absolute grid size-badge -translate-1/2 place-items-center rounded-pill bg-art-ink text-11 font-semi tabular-nums text-on-art shadow-[0_0_0_var(--sz-line)_var(--c-on-art)]"
      style={{ left: x, top: y }}
    >
      {n}
    </b>
  )
}
