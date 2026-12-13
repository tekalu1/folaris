import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon, type IconName } from '../../ui/parts/Icon'
import type { FlowChapter } from './chapters'


const EM = {
  '1': 'size-[1em]!',
  '1.4': 'size-[1.4em]!',
  '1.5': 'size-[1.5em]!',
  '1.8': 'size-[1.8em]!',
  '2.2': 'size-[2.2em]!',
} as const

function I({ name, em = '1.8', className = '' }: { name: IconName; em?: keyof typeof EM; className?: string }) {
  return <Icon name={name} size="sm" className={`${EM[em]} ${className}`} />
}

const LINE = {
  plain: 'h-[.75em] bg-line-2',
  b: 'h-[1em] bg-ink-4',
  d: 'h-[.75em] bg-line',
} as const

function Line({ w, kind = 'plain' }: { w: string; kind?: keyof typeof LINE }) {
  return <span className={`block flex-none rounded-pill ${LINE[kind]} ${w}`} />
}

const IB_TONE = {
  raised: 'bg-raised-2 text-ink-2',
  primary: 'bg-pri text-on-pri',
  ghost: 'text-ink-2',
} as const

function Ib({ name, spot, tone = 'raised', small = false }: { name: IconName; spot?: string; tone?: keyof typeof IB_TONE; small?: boolean }) {
  return (
    <span data-spot={spot} className={`grid flex-none place-items-center rounded-pill ${small ? 'size-[2.8em]' : 'size-[3.6em]'} ${IB_TONE[tone]}`}>
      <I name={name} em={small ? '1.5' : '1.8'} />
    </span>
  )
}

const ART = [
  'from-art-sage to-art-teal',
  'from-art-plum to-art-night',
  'from-art-teal to-art-night',
  'from-art-sky to-art-teal',
  'from-art-rose to-art-plum',
  'from-art-ochre to-art-olive',
] as const

function Mini({ children }: { children: ReactNode }) {
  return (
    <div aria-hidden="true" className="absolute inset-0 flex flex-col text-[length:1.25cqw] leading-[1.3] text-ink select-none">
      {children}
    </div>
  )
}

function Head({ children }: { children: ReactNode }) {
  return <div className="flex h-[6em] flex-none items-center gap-[.9em] px-[2.4em]">{children}</div>
}

type Stage = Exclude<FlowChapter, 'list'>
const STAGES: { value: Stage; icon: IconName }[] = [
  { value: 'plan', icon: 'bulb' },
  { value: 'make', icon: 'film' },
  { value: 'export', icon: 'export' },
]

function MiniSteps({ at }: { at: Stage }) {
  const { t } = useTranslation()
  const name: Record<Stage, string> = { plan: t('frame.step.plan'), make: t('frame.step.make'), export: t('frame.step.export') }
  const now = STAGES.findIndex((s) => s.value === at)
  return (
    <span className="flex flex-none items-center gap-[.2em] rounded-pill bg-field p-[.25em]">
      {STAGES.map((s, k) => (
        <Fragment key={s.value}>
          {k > 0 ? (
            <span className="flex text-ink-4">
              <I name="chevron" em="1" />
            </span>
          ) : null}
          <span
            className={`flex h-[2.6em] items-center gap-[.4em] rounded-pill pr-[1em] pl-[.8em] font-med whitespace-nowrap ${k === now ? 'bg-raised-2 text-ink' : 'text-ink-3'}`}
          >
            <I name={k < now ? 'check' : s.icon} em="1.4" className={k < now ? 'text-accent' : ''} />
            {name[s.value]}
          </span>
        </Fragment>
      ))}
    </span>
  )
}

function WorkHeadMini({ at, end }: { at: Stage; end: ReactNode }) {
  return (
    <Head>
      <Ib name="back" tone="ghost" />
      <Line kind="b" w="w-[9em]" />
      <span className="flex-1" />
      <MiniSteps at={at} />
      <span className="flex-1" />
      {end}
    </Head>
  )
}

const CARDS = [
  { art: ART[0], name: 'w-[52%]', sub: 'w-[30%]' },
  { art: ART[1], name: 'w-[64%]', sub: 'w-[36%]' },
  { art: ART[2], name: 'w-[44%]', sub: 'w-[26%]' },
  { art: ART[3], name: 'w-[58%]', sub: 'w-[32%]' },
  { art: ART[3], name: 'w-[70%]', sub: 'w-[30%]' },
  { art: ART[1], name: 'w-[48%]', sub: 'w-[28%]' },
  { art: ART[4], name: 'w-[40%]', sub: 'w-[34%]' },
  { art: ART[5], name: 'w-[60%]', sub: 'w-[30%]' },
] as const

function ListMini() {
  const { t } = useTranslation()
  return (
    <Mini>
      <Head>
        <span className="flex items-baseline gap-[.6em]" translate="no">
          <span className="font-display text-[2.6em] leading-none tracking-display italic">Folaris</span>
        </span>
        <span className="flex-1" />
        <Ib name="search" />
        <Ib name="plus" spot="plus" />
      </Head>
      <div className="flex items-end gap-[1em] px-[3em] pt-[.6em] pb-[2em]">
        <span className="font-display text-[5.4em] leading-none tracking-display">{t('works.title')}</span>
        <span className="mb-[.2em] text-[1.4em] text-ink-3">{CARDS.length}</span>
        <span data-spot="kinds" className="ml-auto flex gap-[.2em] rounded-[.9em] bg-field p-[.25em]">
          {(['grid', 'studio', 'short'] as const).map((icon, k) => (
            <span key={icon} className={`grid h-[2.6em] w-[2.8em] place-items-center rounded-[.65em] ${k === 0 ? 'bg-ind text-ink' : 'text-ink-3'}`}>
              <I name={icon} em="1.5" />
            </span>
          ))}
        </span>
      </div>
      <div className="grid grid-cols-4 gap-x-[1.4em] gap-y-[2em] px-[3em]">
        {CARDS.map((card, i) => (
          <span key={i} className="flex flex-col gap-[.7em]">
            <span className={`block aspect-video rounded-[.9em] bg-linear-160 ${card.art}`} />
            <span className="flex items-center gap-[.6em]">
              <Line kind="b" w={card.name} />
              {i === 0 ? (
                <span data-spot="more" className="ml-auto grid h-[2em] w-[2.4em] place-items-center rounded-[.5em] text-ink-3">
                  <I name="more" em="1.5" />
                </span>
              ) : null}
            </span>
            <Line kind="d" w={card.sub} />
          </span>
        ))}
      </div>
    </Mini>
  )
}

function Message({ me = false, lines }: { me?: boolean; lines: string[] }) {
  const body = lines.map((w, k) => <Line key={k} w={w} />)
  if (me) {
    return (
      <div className="flex justify-end">
        <span className="flex flex-[0_0_52%] flex-col gap-[.8em] rounded-[1.4em] bg-raised-2 px-[1.3em] py-[1.1em]">{body}</span>
      </div>
    )
  }
  return (
    <div className="flex items-start gap-[1em]">
      <I name="sparkle" className="text-ai" />
      <span className="flex flex-1 flex-col gap-[.8em] pt-[.4em]">{body}</span>
    </div>
  )
}

function PlanMini() {
  const { t } = useTranslation()
  return (
    <Mini>
      <WorkHeadMini
        at="plan"
        end={
          <span className="flex h-[3.2em] flex-none items-center gap-[.5em] rounded-pill bg-pri pr-[1.2em] pl-[.9em] font-med whitespace-nowrap text-on-pri">
            <I name="film" em="1.4" />
            {t('frame.next.make0')}
          </span>
        }
      />
      <div className="grid min-h-0 flex-1 grid-cols-[1.6fr_1fr] gap-[1.8em] px-[2.4em] pb-[2.4em]">
        <div data-spot="chat" className="flex min-h-0 flex-col gap-[1.6em] px-[3.6em] pt-[1.2em]">
          <Message lines={['w-[92%]', 'w-[84%]', 'w-[48%]']} />
          <Message me lines={['w-[90%]', 'w-[62%]']} />
          <Message lines={['w-[86%]', 'w-[70%]']} />
          <div data-spot="one" className="ml-[2.8em] flex gap-[.6em] self-start">
            {['w-[5em]', 'w-[4em]', 'w-[6em]'].map((w) => (
              <span key={w} className="flex h-[2.6em] items-center rounded-pill bg-btn px-[1.2em]">
                <Line kind="b" w={w} />
              </span>
            ))}
          </div>
          <div className="mt-auto flex h-[4.8em] flex-none items-center gap-[1em] rounded-pill bg-field pr-[.7em] pl-[1.6em]">
            <Line kind="d" w="w-[40%]" />
            <span className="flex-1" />
            <span data-spot="auto" className="flex h-[2.8em] flex-none items-center gap-[.4em] rounded-pill bg-btn px-[1em] text-ink-2">
              <I name="auto" em="1.4" />
              <Line kind="b" w="w-[2.4em]" />
            </span>
            <Ib name="send" tone="primary" small />
          </div>
        </div>
        <div className="flex min-h-0 flex-col gap-[1.4em] rounded-[1.4em] bg-panel p-[1.2em]">
          <span data-spot="docs" className="flex gap-[.3em] self-start rounded-[.9em] bg-field p-[.25em]">
            {(['bulb', 'book', 'script', 'layers'] as const).map((icon, k) => (
              <span key={icon} className={`grid h-[2.6em] w-[3em] place-items-center rounded-[.65em] ${k === 0 ? 'bg-ind text-ink' : 'text-ink-3'}`}>
                <I name={icon} em="1.4" />
              </span>
            ))}
          </span>
          <div className="flex flex-col gap-[.9em] px-[.6em]">
            <Line kind="b" w="w-[60%]" />
            <span className="h-[.6em]" />
            <Line w="w-[94%]" />
            <Line w="w-[88%]" />
            <span className="-mx-[.6em] flex items-center gap-[.6em] rounded-[.6em] bg-sel px-[.6em] py-[.5em]">
              <Line w="w-[70%]" />
              <span className="flex-1" />
              <span data-spot="pin" className="grid size-[2.4em] flex-none place-items-center rounded-pill bg-accent text-on-accent shadow-pin">
                <I name="pin" em="1.4" />
              </span>
            </span>
            <Line w="w-[80%]" />
            <Line w="w-[90%]" />
            <span className="h-[.6em]" />
            <Line kind="b" w="w-[46%]" />
            <Line w="w-[92%]" />
            <Line w="w-[74%]" />
          </div>
        </div>
      </div>
    </Mini>
  )
}

const WAVE = ['h-[30%]', 'h-[67%]', 'h-[44%]', 'h-[81%]', 'h-[58%]', 'h-[35%]', 'h-[72%]', 'h-[49%]', 'h-[86%]', 'h-[63%]'] as const
const GROW = { 2: 'flex-2', 3: 'flex-3', 4: 'flex-4', 5: 'flex-5' } as const
type Grow = keyof typeof GROW

function Track({ icon, blocks, kind }: { icon: IconName; blocks: Grow[]; kind: 'block' | 'art' | 'wave' }) {
  return (
    <div className="flex h-[2.6em] items-center gap-[1em]">
      <I name={icon} em="1.5" className="text-ink-3" />
      <span className="flex h-full flex-1 gap-[.4em]">
        {blocks.map((grow, i) =>
          kind === 'wave' ? (
            <span key={i} className={`flex items-center gap-[.25em] ${GROW[grow]}`}>
              {Array.from({ length: Math.round(grow * 2.4) }, (_, k) => (
                <span key={k} className={`block w-[.3em] rounded-pill bg-ink-4 ${WAVE[(k * 3 + i) % WAVE.length]}`} />
              ))}
            </span>
          ) : (
            <span key={i} className={`rounded-[.5em] ${GROW[grow]} ${kind === 'art' ? `bg-linear-160 ${ART[i % ART.length]}` : 'bg-raised-2'}`} />
          ),
        )}
      </span>
    </div>
  )
}

function MakeMini() {
  return (
    <Mini>
      <WorkHeadMini
        at="make"
        end={
          <span className="flex flex-none gap-[.6em] rounded-pill bg-field p-[.4em]">
            <Ib name="pin" tone="ghost" />
            <Ib name="pencil" tone="ghost" spot="pencil" />
            <Ib name="sparkle" tone="primary" spot="ai" />
          </span>
        }
      />
      <div className="grid min-h-0 flex-1 grid-rows-[1fr_auto] gap-[1.8em] px-[2.4em] pb-[2.4em]">
        <div data-spot="stage" className="relative grid min-h-0 place-items-center overflow-hidden rounded-[1.4em] bg-stage">
          <span className={`relative block aspect-video h-[88%] overflow-hidden rounded-[.6em] bg-linear-160 ${ART[0]}`}>
            <span data-spot="mark" className="absolute top-[30%] left-[30%] flex items-start gap-[.8em]">
              <span className="grid size-[2.4em] flex-none place-items-center rounded-pill bg-accent text-on-accent shadow-pin">
                <I name="pin" em="1.4" />
              </span>
              <span className="flex w-[14em] flex-col gap-[.7em] rounded-[1.2em] bg-raised-2 px-[1.1em] py-[1em] shadow-pin">
                <Line w="w-[92%]" />
                <Line w="w-[60%]" />
              </span>
            </span>
          </span>
        </div>
        <div className="relative flex flex-col gap-[.6em] pt-[.4em]">
          <Track icon="caption" kind="block" blocks={[3, 2, 4, 3]} />
          <Track icon="image" kind="art" blocks={[2, 2, 3, 2, 3]} />
          <Track icon="audio" kind="wave" blocks={[5, 4, 3]} />
          <span className="absolute top-0 bottom-0 left-[34%] w-[.2em] rounded-pill bg-ink" />
        </div>
      </div>
    </Mini>
  )
}

function ExportMini() {
  const { t } = useTranslation()
  return (
    <Mini>
      <WorkHeadMini at="export" end={<span className="w-[9em] flex-none" />} />
      <div className="grid min-h-0 flex-1 content-center place-items-center gap-[2.2em] px-[2.4em] pb-[2.4em]">
        <span className={`grid aspect-video w-[46em] place-items-center overflow-hidden rounded-[1.2em] bg-linear-160 ${ART[0]}`}>
          <span className="grid size-[5em] place-items-center rounded-pill bg-kind-bg text-on-art">
            <I name="play" em="2.2" />
          </span>
        </span>
        <span className="flex w-[46em] flex-col gap-[.8em]">
          <span className="block h-[.4em] w-full rounded-pill bg-accent" />
          <span className="flex justify-between">
            <Line kind="d" w="w-[6em]" />
            <Line kind="d" w="w-[4em]" />
          </span>
        </span>
        <span className="flex items-center gap-[1em]">
          <span data-spot="export" className="flex h-[3.6em] items-center gap-[.6em] rounded-[1em] bg-pri pr-[1.6em] pl-[1.2em] text-[1.2em] font-med text-on-pri">
            <I name="export" em="1.4" />
            {t('export.go')}
          </span>
          <Ib name="download" spot="download" />
          <Ib name="refresh" spot="again" />
        </span>
      </div>
    </Mini>
  )
}

export const MINIS: Record<FlowChapter, () => ReactNode> = {
  list: ListMini,
  plan: PlanMini,
  make: MakeMini,
  export: ExportMini,
}
