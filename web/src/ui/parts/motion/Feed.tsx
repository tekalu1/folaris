import { motion, useReducedMotionConfig } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../Button'
import { Presence } from './Presence'
import { arrivalMotion } from './presets'
import { tokenPx } from './values'

interface FeedItem {
  key: string
  node: ReactNode
  own?: boolean
}

interface FeedProps {
  items: readonly FeedItem[]
  group?: string | null
  className?: string
}

function scroller(el: HTMLElement | null): HTMLElement | null {
  for (let at = el?.parentElement ?? null; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at)
    if (overflowY === 'auto' || overflowY === 'scroll') return at
  }
  return null
}

export interface FeedMove {
  regrouped?: boolean
  added: number
  own?: boolean
  atBottom: boolean
  grew?: boolean
}

export function feedMove({ regrouped = false, added, own = false, atBottom, grew }: FeedMove): 'bottom' | 'mark' | 'none' {
  if (regrouped) return 'bottom'
  if (added > 0) return own || atBottom ? 'bottom' : 'mark'
  if (grew !== undefined) return atBottom ? 'bottom' : grew ? 'mark' : 'none'
  return 'none'
}

export function Feed({ items, group = null, className = '' }: FeedProps) {
  const { t } = useTranslation()
  const list = useRef<HTMLDivElement | null>(null)
  const shown = useRef<{ group: string | null; keys: ReadonlySet<string> } | null>(null)
  const before = shown.current && shown.current.group === group ? shown.current.keys : null
  const arrived = before ? items.filter((item) => !before.has(item.key)) : []
  const fresh = arrived.length
  const own = arrived.some((item) => item.own)
  const stick = useRef(true)
  const [mark, setMark] = useState(false)

  useEffect(() => {
    shown.current = { group, keys: new Set(items.map((item) => item.key)) }
  })

  useEffect(() => {
    const box = scroller(list.current)
    if (!box) return
    const slack = tokenPx('sp-5')
    const onScroll = () => {
      stick.current = box.scrollTop + box.clientHeight >= box.scrollHeight - slack
      if (stick.current) setMark(false)
    }
    box.addEventListener('scroll', onScroll, { passive: true })
    let height = list.current?.scrollHeight ?? 0
    const watch = new ResizeObserver(() => {
      const next = list.current?.scrollHeight ?? 0
      const move = feedMove({ added: 0, atBottom: stick.current, grew: next > height })
      if (move === 'bottom') box.scrollTop = box.scrollHeight
      else if (move === 'mark') setMark(true)
      height = next
    })
    watch.observe(box)
    if (list.current) watch.observe(list.current)
    box.scrollTop = box.scrollHeight
    return () => {
      box.removeEventListener('scroll', onScroll)
      watch.disconnect()
    }
  }, [])

  useLayoutEffect(() => {
    const move = feedMove({ regrouped: before === null, added: fresh, own, atBottom: stick.current })
    if (move === 'none') return
    if (move === 'mark') {
      setMark(true)
      return
    }
    stick.current = true
    setMark(false)
    const box = scroller(list.current)
    if (box) box.scrollTop = box.scrollHeight
  }, [fresh, own, before, group])

  function goBottom() {
    stick.current = true
    setMark(false)
    const box = scroller(list.current)
    if (box) box.scrollTop = box.scrollHeight
  }

  const { initial, animate, transition } = arrivalMotion(Boolean(useReducedMotionConfig()))
  return (
    <div ref={list} className={className}>
      {items.map(({ key, node }) => (
        <motion.div key={key} initial={before && !before.has(key) ? initial : false} animate={animate} transition={transition}>
          {node}
        </motion.div>
      ))}
      <Presence show={mark} kind="pop" from="down" className="pointer-events-none sticky bottom-sp-3 z-1 flex justify-center">
        <Button variant="tag" icon="down" onClick={goBottom} className="pointer-events-auto">
          {t('chat.newMessages')}
        </Button>
      </Presence>
    </div>
  )
}
