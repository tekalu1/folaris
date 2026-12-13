import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import { MAX_MARK_COMMENT, MAX_MARKS } from '@shared/marks'
import type { Mark, MarkTarget } from '../types'

export type MarkEntry = Mark & { key: string }

export interface MarkSpot {
  x: number
  y: number
  w?: number
  h?: number
}

export interface MarkBoard {
  marks: readonly MarkEntry[]
  marking: boolean
  leaving: boolean
  focused: number | null
  toggle: () => void
  stay: () => void
  add: (target: MarkTarget, label: string) => number | null
  remove: (n: number) => void
  comment: (n: number, text: string) => void
  discard: () => void
  sent: () => void
  end: () => void
  focus: (n: number | null) => void
  find: (match: (target: MarkTarget) => boolean) => MarkEntry | undefined
  bindSender: (send: (() => void) | null) => void
  sendNow: () => void
}

interface BoardOptions {
  onAdd?: () => void
  sendMarks?: (marks: Mark[]) => void
}

let serial = 0

export function toMarks(entries: readonly MarkEntry[]): Mark[] {
  return entries.map(({ n, comment, label, target }) => ({ n, comment: comment.trim(), label, target }))
}

export function useMarkBoard({ onAdd, sendMarks }: BoardOptions = {}): MarkBoard {
  const [marks, setMarks] = useState<MarkEntry[]>([])
  const [marking, setMarking] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [focused, setFocused] = useState<number | null>(null)
  const sender = useRef<(() => void) | null>(null)
  const latest = useRef(marks)
  latest.current = marks
  const hooks = useRef({ onAdd, sendMarks })
  hooks.current = { onAdd, sendMarks }

  const sent = useCallback(() => {
    setMarks([])
    setMarking(false)
    setLeaving(false)
    setFocused(null)
  }, [])

  const toggle = useCallback(() => {
    if (leaving) {
      setLeaving(false)
      return
    }
    if (!marking) {
      setMarking(true)
      return
    }
    if (latest.current.length > 0) setLeaving(true)
    else setMarking(false)
  }, [leaving, marking])

  const add = useCallback((target: MarkTarget, label: string) => {
    const now = latest.current
    if (now.length >= MAX_MARKS) return null
    const n = now.length + 1
    serial += 1
    const next = [...now, { key: `mk-${serial}`, n, comment: '', label, target }]
    latest.current = next
    setMarks(next)
    setFocused(n)
    hooks.current.onAdd?.()
    return n
  }, [])

  const remove = useCallback((n: number) => {
    setMarks((now) => now.filter((m) => m.n !== n).map((m, i) => (m.n === i + 1 ? m : { ...m, n: i + 1 })))
    setFocused(null)
  }, [])

  const comment = useCallback((n: number, text: string) => {
    setMarks((now) => now.map((m) => (m.n === n ? { ...m, comment: text.slice(0, MAX_MARK_COMMENT) } : m)))
  }, [])

  const end = useCallback(() => {
    setMarking(false)
    setLeaving(false)
  }, [])

  const find = useCallback((match: (target: MarkTarget) => boolean) => latest.current.find((m) => match(m.target)), [])

  const bindSender = useCallback((send: (() => void) | null) => {
    sender.current = send
  }, [])

  const sendNow = useCallback(() => {
    setLeaving(false)
    if (sender.current) {
      sender.current()
      return
    }
    const now = latest.current
    if (now.length > 0) hooks.current.sendMarks?.(toMarks(now))
    sent()
  }, [sent])

  return useMemo(
    () => ({
      marks,
      marking,
      leaving,
      focused,
      toggle,
      stay: () => setLeaving(false),
      add,
      remove,
      comment,
      discard: sent,
      sent,
      end,
      focus: setFocused,
      find,
      bindSender,
      sendNow,
    }),
    [marks, marking, leaving, focused, toggle, add, remove, comment, sent, end, find, bindSender, sendNow],
  )
}

export function sameSpot(a: MarkTarget, b: MarkTarget): boolean {
  switch (a.kind) {
    case 'item':
      return b.kind === 'item' && a.doc === b.doc && a.itemId === b.itemId
    case 'row':
      return b.kind === 'row' && a.doc === b.doc && a.table === b.table && a.rowId === b.rowId
    case 'source':
      return b.kind === 'source' && a.sourceId === b.sourceId
    case 'scene':
      return b.kind === 'scene' && a.beatId === b.beatId
    case 'reference':
      return b.kind === 'reference' && a.refId === b.refId
    case 'text':
      return b.kind === 'text' && a.doc === b.doc && a.itemId === b.itemId && a.start === b.start && a.end === b.end
    case 'shown':
      return b.kind === 'shown' && a.show === b.show && a.item === b.item
    case 'preview':
      return false
  }
}

export function headOf(text: string, size = 24): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, size)
}

export const MarksContext = createContext<MarkBoard | null>(null)

export function useMarks(): MarkBoard | null {
  return useContext(MarksContext)
}

export function placeKey(target: MarkSpot): string {
  const cx = target.x + (target.w ?? 0) / 2
  const cy = target.y + (target.h ?? 0) / 2
  const col = cx < 0.36 ? 'left' : cx > 0.64 ? 'right' : ''
  const row = cy < 0.36 ? 'Top' : cy > 0.64 ? 'Bottom' : ''
  if (!col && !row) return 'center'
  if (!col) return row === 'Top' ? 'top' : 'bottom'
  return col + row
}

export function pct(v: number): string {
  return `${Math.round(v * 1000) / 10}%`
}
