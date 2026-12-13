import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Brand } from '../parts/Brand'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { Presence } from '../parts/motion/Presence'
import { Spin } from '../parts/motion/Spin'
import { Turn } from '../parts/motion/Turn'
import { tokenPx } from '../parts/motion/values'
import { SearchPill } from '../parts/SearchPill'
import { useNarrow } from './narrow'
import { NewWorkDialog, type NewWork } from './NewWorkDialog'

interface ListSearch {
  open: boolean
  onOpenChange: (open: boolean) => void
  value: string
  onChange: (value: string) => void
}

interface ListHeadProps {
  onNew?: (work: NewWork) => Promise<string | undefined>
  onCreate?: () => void
  creating?: boolean
  newBlocked?: string
  search?: ListSearch
  compact?: boolean
}

function useSearchReach(compact: boolean) {
  const head = useRef<HTMLElement | null>(null)
  const brand = useRef<HTMLHeadingElement | null>(null)
  const slot = useRef<HTMLDivElement | null>(null)
  const [reach, setReach] = useState({ toEdge: 0, toBrand: 0 })
  useLayoutEffect(() => {
    const h = head.current
    const s = slot.current
    if (!h || !s) return
    const measure = () => {
      const right = s.getBoundingClientRect().right
      const edge = h.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(h).paddingLeft)
      const named = brand.current?.getBoundingClientRect().right
      setReach((was) => ({
        toEdge: Math.round(right - edge),
        toBrand: named === undefined ? was.toBrand : Math.round(right - named - tokenPx('sp-5')),
      }))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(h)
    return () => watch.disconnect()
  }, [compact])
  return { head, brand, slot, width: compact ? reach.toEdge : Math.min(tokenPx('sz-search-w'), reach.toBrand) }
}

export function ListHead({ onNew, onCreate, creating, newBlocked, search, compact }: ListHeadProps) {
  const { t } = useTranslation()
  const narrow = useNarrow()
  const ph = compact ?? narrow
  const plus = useRef<HTMLButtonElement | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const menuId = useId()
  const { head, brand, slot, width } = useSearchReach(ph)
  const hideBrand = ph && search?.open === true
  return (
    <header
      ref={head}
      className={
        ph
          ? 'flex h-head-ph flex-none items-center gap-sp-2 pr-sp-3 pl-sp-4'
          : 'flex h-head-ls flex-none items-center gap-sp-2 px-sp-7'
      }
    >
      <Presence show={!hideBrand} kind="fade">
        <Brand ref={brand} />
      </Presence>
      <div className="ml-auto flex items-center gap-sp-2">
        {search && (
          <div ref={slot} className="flex-none">
            <SearchPill
              open={search.open}
              onOpenChange={search.onOpenChange}
              value={search.value}
              onChange={search.onChange}
              openLabel={t('works.search')}
              closeLabel={t('works.searchStop')}
              fieldLabel={t('works.searchField')}
              placeholder={t('works.search')}
              width={width}
            />
          </div>
        )}
        {onCreate ? (
          <Button
            icon="plus"
            lead={
              creating ? (
                <Spin>
                  <Icon name="spinner" size="md" />
                </Spin>
              ) : (
                <Icon name="plus" size="md" />
              )
            }
            tone="accent"
            label={t('frame.newVideo')}
            blocked={newBlocked}
            disabled={creating}
            onClick={onCreate}
          >
            {ph ? undefined : t('frame.newVideo')}
          </Button>
        ) : (
          <>
            <Button
              ref={plus}
              icon="plus"
              lead={
                <Turn on={newOpen}>
                  <Icon name="plus" size="md" />
                </Turn>
              }
              tone="accent"
              label={t('frame.newWork')}
              blocked={newBlocked}
              popup="dialog"
              expanded={newOpen}
              controls={menuId}
              onClick={() => setNewOpen((on) => !on)}
            />
            {onNew ? <NewWorkDialog id={menuId} open={newOpen} onClose={() => setNewOpen(false)} anchor={plus} onMake={onNew} /> : null}
          </>
        )}
      </div>
    </header>
  )
}
