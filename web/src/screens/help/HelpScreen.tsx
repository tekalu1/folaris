import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { HELP_CHAPTERS, isHelpAnchor, type HelpAnchor } from '../../lib/help'
import { AppFrame } from '../../ui/blocks/AppFrame'
import { useNarrow } from '../../ui/blocks/narrow'
import { Brand } from '../../ui/parts/Brand'
import { Button } from '../../ui/parts/Button'
import { Disclosure } from '../../ui/parts/Disclosure'
import { Icon, type IconName } from '../../ui/parts/Icon'
import { useGlide } from '../../ui/parts/motion/glide'
import { Spotlight } from '../../ui/parts/motion/Spotlight'
import { Point } from '../../ui/parts/Point'
import { Steps } from '../../ui/parts/Steps'
import { chaptersOf, questionsOf, type HelpChapter } from './chapters'
import { MINIS } from './minis'

const READ_LINE = 80
const LAND = 8

function ChapterHead({ icon, text }: { icon: IconName; text: string }) {
  return (
    <h3 className="mb-sp-4 flex items-center gap-sp-3 font-display text-28 leading-tight tracking-display text-ink sm:mb-sp-5 sm:text-40">
      <span className="grid size-btn flex-none place-items-center rounded-pill bg-raised text-ink-2 sm:size-btn-lg">
        <Icon name={icon} />
      </span>
      {text}
    </h3>
  )
}

function Chapter({ chapter }: { chapter: HelpChapter }) {
  const [hover, setHover] = useState<string | null>(null)
  const [pinned, setPinned] = useState<string | null>(null)
  const lit = hover ?? pinned
  const Mini = MINIS[chapter.id]
  return (
    <section id={chapter.id} className="pt-sp-7 first:pt-sp-5 sm:pt-sp-8 sm:first:pt-sp-6">
      <ChapterHead icon={chapter.icon} text={chapter.title} />
      <div className="grid items-center gap-sp-3 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] sm:gap-sp-6">
        <Spotlight target={lit} className="aspect-[16/10] rounded-lg bg-bg shadow-pop">
          <Mini />
        </Spotlight>
        <ul className="flex flex-col gap-sp-1">
          {chapter.points.map((point) => (
            <li key={point.spot}>
              <Point
                icon={point.icon}
                title={point.title}
                sub={point.sub}
                on={lit === point.spot}
                pinned={pinned === point.spot}
                onLight={() => setHover(point.spot)}
                onRest={() => setHover(null)}
                onPin={() => {
                  if (pinned === point.spot) {
                    setPinned(null)
                    setHover(null)
                  } else setPinned(point.spot)
                }}
              />
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

export function HelpScreen() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const narrow = useNarrow()
  const glide = useGlide()
  const box = useRef<HTMLDivElement | null>(null)
  const nav = useRef<HTMLDivElement | null>(null)
  const [at, setAt] = useState<HelpAnchor>('list')
  const chapters = chaptersOf(t)
  const questions = questionsOf(t)

  const topOf = useCallback((id: HelpAnchor): number | null => {
    const frame = box.current
    const section = frame?.querySelector<HTMLElement>(`#${id}`)
    if (!frame || !section) return null
    return section.getBoundingClientRect().top - frame.getBoundingClientRect().top + frame.scrollTop
  }, [])

  const spy = useCallback(() => {
    const frame = box.current
    if (!frame) return
    const line = frame.scrollTop + (nav.current?.offsetHeight ?? 0) + READ_LINE
    let now: HelpAnchor = HELP_CHAPTERS[0]
    for (const id of HELP_CHAPTERS) {
      const top = topOf(id)
      if (top !== null && top <= line) now = id
    }
    if (frame.scrollTop + frame.clientHeight >= frame.scrollHeight - 4) now = 'faq'
    setAt(now)
  }, [topOf])

  const landOf = useCallback(
    (id: HelpAnchor) => {
      const top = topOf(id)
      return top === null ? null : top - (nav.current?.offsetHeight ?? 0) + LAND
    },
    [topOf],
  )

  const go = (id: HelpAnchor) => {
    const top = landOf(id)
    if (box.current && top !== null) glide(box.current, top)
  }

  const hash = decodeURIComponent(location.hash.replace(/^#/, ''))
  useLayoutEffect(() => {
    const frame = box.current
    if (!frame || !isHelpAnchor(hash)) return
    const top = landOf(hash)
    if (top !== null) frame.scrollTop = top
    spy()
  }, [hash, location.key, landOf, spy])

  useEffect(() => {
    const frame = box.current
    if (!frame) return
    frame.addEventListener('scroll', spy, { passive: true })
    return () => frame.removeEventListener('scroll', spy)
  }, [spy])

  const back = () => (location.key !== 'default' ? navigate(-1) : navigate('/'))

  return (
    <AppFrame
      head={
        <header
          className={
            narrow ? 'flex h-head-ph flex-none items-center gap-sp-2 pr-sp-3 pl-sp-2' : 'flex h-head-ls flex-none items-center gap-sp-3 px-sp-6'
          }
        >
          <Button icon="back" label={t('help.back')} onClick={back} />
          <Brand />
        </header>
      }
    >
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-help-w px-sp-4 sm:px-sp-7">
          <h2 className="mt-sp-2 mb-sp-2 font-display text-40 leading-tight tracking-display text-ink sm:mb-sp-4 sm:text-56">{t('menu.help')}</h2>
        </div>
        <div
          ref={nav}
          className="sticky top-0 z-10 bg-bg after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-sp-6 after:bg-linear-to-b after:from-bg after:to-transparent"
        >
          <div className="mx-auto flex max-w-help-w items-center px-sp-4 pt-sp-2 pb-sp-3 sm:px-sp-7">
            <Steps<HelpAnchor>
              label={t('help.nav')}
              items={chapters.map((c) => ({ value: c.id, icon: c.icon, text: c.title }))}
              aside={{ value: 'faq', icon: 'question', text: t('help.ch.faq') }}
              value={at}
              done={[]}
              compact={narrow}
              onSelect={go}
            />
          </div>
        </div>
        <div className="mx-auto max-w-help-w px-sp-4 pb-[25vh] sm:px-sp-7">
          {chapters.map((chapter) => (
            <Chapter key={chapter.id} chapter={chapter} />
          ))}
          <section id="faq" className="pt-sp-7 sm:pt-sp-8">
            <ChapterHead icon="question" text={t('help.ch.faq')} />
            <div className="flex max-w-qa-w flex-col gap-sp-1">
              {questions.map((qa) => (
                <Disclosure key={qa.question} question={qa.question}>
                  {qa.answers.map((answer) => (
                    <p key={answer}>{answer}</p>
                  ))}
                </Disclosure>
              ))}
            </div>
          </section>
        </div>
      </div>
    </AppFrame>
  )
}
