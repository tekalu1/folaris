import { useTranslation } from 'react-i18next'
import type { HelpAnchor } from '../../lib/help'
import type { IconName } from '../../ui/parts/Icon'

export type FlowChapter = Exclude<HelpAnchor, 'faq'>

interface HelpPoint {
  icon: IconName
  title: string
  sub?: string
  spot: string
}

export interface HelpChapter {
  id: FlowChapter
  icon: IconName
  title: string
  points: HelpPoint[]
}

export interface HelpQuestion {
  question: string
  answers: string[]
}

type T = ReturnType<typeof useTranslation>['t']

export function chaptersOf(t: T): HelpChapter[] {
  return [
    {
      id: 'list',
      icon: 'grid',
      title: t('help.ch.list'),
      points: [
        { icon: 'plus', title: t('help.pt.list.new'), sub: t('help.pt.list.newSub'), spot: 'plus' },
        { icon: 'grid', title: t('help.pt.list.kinds'), spot: 'kinds' },
        { icon: 'more', title: t('help.pt.list.files'), spot: 'more' },
      ],
    },
    {
      id: 'plan',
      icon: 'bulb',
      title: t('frame.step.plan'),
      points: [
        { icon: 'chat', title: t('help.pt.plan.chat'), spot: 'chat' },
        { icon: 'question', title: t('help.pt.plan.one'), sub: t('help.pt.plan.oneSub'), spot: 'one' },
        { icon: 'auto', title: t('help.pt.plan.auto'), sub: t('help.pt.plan.autoSub'), spot: 'auto' },
        { icon: 'doc', title: t('help.pt.plan.docs'), sub: t('help.pt.plan.docsSub'), spot: 'docs' },
        { icon: 'pin', title: t('help.pt.plan.pin'), sub: t('help.pt.plan.pinSub'), spot: 'pin' },
      ],
    },
    {
      id: 'make',
      icon: 'film',
      title: t('frame.step.make'),
      points: [
        { icon: 'studio', title: t('help.pt.make.stage'), spot: 'stage' },
        { icon: 'pin', title: t('help.pt.make.mark'), spot: 'mark' },
        { icon: 'sparkle', title: t('help.pt.make.ai'), sub: t('help.pt.make.aiSub'), spot: 'ai' },
        { icon: 'pencil', title: t('help.pt.make.hand'), sub: t('help.pt.make.handSub'), spot: 'pencil' },
      ],
    },
    {
      id: 'export',
      icon: 'export',
      title: t('frame.step.export'),
      points: [
        { icon: 'export', title: t('help.pt.export.go'), sub: t('help.pt.export.goSub'), spot: 'export' },
        { icon: 'download', title: t('help.pt.export.save'), spot: 'download' },
        { icon: 'refresh', title: t('help.pt.export.again'), sub: t('help.pt.export.againSub'), spot: 'again' },
      ],
    },
  ]
}

export function questionsOf(t: T): HelpQuestion[] {
  return [
    { question: t('help.qa.ai.q'), answers: [t('help.qa.ai.a'), t('help.qa.ai.hand')] },
    { question: t('help.qa.gone.q'), answers: [t('help.qa.gone.a')] },
  ]
}
