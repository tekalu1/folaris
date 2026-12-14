import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon, type IconName } from '../parts/Icon'
import { Segmented } from '../parts/Segmented'
import { Presence } from '../parts/motion/Presence'
import { MarkButton } from './MarkButton'

export type PlanTab = 'brief' | 'research' | 'script' | 'refs'

const TAB_ICON: Record<PlanTab, IconName> = { brief: 'bulb', research: 'book', script: 'script', refs: 'layers' }
const ORDER: PlanTab[] = ['brief', 'refs', 'research', 'script']

// i18n-dynamic: planDocs.tab.

interface PlanDocsProps {
  tab: PlanTab
  tabs: PlanTab[]
  onTab: (tab: PlanTab) => void
  narrow: boolean
  className?: string
  children: ReactNode
}

export function PlanDocs({ tab, tabs, onTab, narrow, className = '', children }: PlanDocsProps) {
  const { t } = useTranslation()
  const body = useRef<HTMLDivElement | null>(null)
  const [seen, setSeen] = useState(tab)
  const [switched, setSwitched] = useState(false)
  if (seen !== tab) {
    setSeen(tab)
    setSwitched(true)
  }

  useEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [tab])

  const items = ORDER.filter((v) => v === tab || tabs.includes(v)).map((v) => ({ value: v, icon: TAB_ICON[v], text: t(`planDocs.tab.${v}`) }))
  return (
    <section aria-label={t('planDocs.label')} className={`flex min-h-0 flex-col overflow-hidden ${narrow ? '' : 'rounded-lg bg-panel'} ${className}`}>
      <div className={`flex flex-none items-center gap-sp-2 px-sp-3 ${narrow ? 'py-sp-1' : 'py-sp-2'}`}>
        <Segmented role="tab" fill={narrow} label={t('planDocs.label')} items={items} value={tab} onChange={onTab} />
        {narrow ? null : <span className="flex-1" />}
        <MarkButton target="doc" />
      </div>
      <div ref={body} className={`relative min-h-0 flex-1 overflow-auto pt-sp-2 ${narrow ? 'px-sp-3 pb-sp-7' : 'px-sp-4 pb-sp-6'}`}>
        <Presence key={tab} show appear={switched} kind="slide" from="down">
          <div role="tabpanel" aria-label={t(`planDocs.tab.${tab}`)} className="flex min-w-0 flex-col gap-sp-3">
            {children}
          </div>
        </Presence>
      </div>
    </section>
  )
}

export function DocEmpty({ icon, text }: { icon: IconName; text: string }) {
  return (
    <div className="flex flex-col items-center gap-sp-2 px-sp-4 py-sp-7 text-center text-13 text-ink-3">
      <Icon name={icon} size="lg" />
      <p>{text}</p>
    </div>
  )
}
