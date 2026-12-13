import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Citation, DocumentEvidence, DocumentsView, DroppedFinding, Finding } from '@shared/types'
import { fullNumber, minutesSeconds } from '../../../lib/bundle'
import { pageUrl } from '../../../lib/api'
import { Button } from '../../parts/Button'
import { Disclosure } from '../../parts/Disclosure'
import { Icon } from '../../parts/Icon'
import { Notice } from '../../parts/Notice'
import { PageImage } from '../../parts/PageImage'
import { Lightbox } from '../../parts/motion/Lightbox'
import { Spin } from '../../parts/motion/Spin'
import { tokenPx } from '../../parts/motion/values'

// i18n-dynamic: sources.dropped.reason.

function Measured({ view, evidence, quiet = false }: { view: DocumentsView; evidence: DocumentEvidence; quiet?: boolean }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const reading = evidence.reading
  const time = minutesSeconds(reading.elapsedMs)
  const estimated = reading.inputTokens === null
  const items = [
    { key: 'request', text: view.mode === 'fake' ? t('sources.measured.fake') : t('sources.measured.real') },
    {
      key: 'tokens',
      text: estimated
        ? t('sources.tokens', { n: fullNumber(reading.estimatedTokens ?? view.estimatedTokens, lang) })
        : t('sources.measured.input', { n: fullNumber(reading.inputTokens ?? 0, lang) }),
      tag: estimated ? t('sources.measured.estimated') : undefined,
    },
    { key: 'pages', text: t('sources.pages', { count: reading.pages, n: fullNumber(reading.pages, lang) }) },
    { key: 'time', text: t('sources.measured.time', { m: time.m, s: time.s }) },
  ]
  return (
    <div className="flex flex-col gap-sp-2">
      <ul aria-label={t('sources.measured.label')} className={`flex flex-wrap items-baseline gap-x-sp-2 gap-y-sp-1 leading-snug ${quiet ? 'text-12 text-ink-2' : 'text-14 text-ink'}`}>
        {items.map((item, k) => (
          <li key={item.key} className="flex items-baseline gap-sp-2 tabular-nums">
            {k > 0 ? (
              <span aria-hidden="true" className="text-ink-4">
                ·
              </span>
            ) : null}
            <span className={k === 0 && !quiet ? 'font-semi' : 'font-med'}>{item.text}</span>
            {item.tag ? <span className="rounded-pill bg-raised px-sp-2 text-11 font-med text-ink-2">{item.tag}</span> : null}
          </li>
        ))}
      </ul>
      {reading.question ? <p className="text-12 leading-snug text-ink-2 break-words">{reading.question}</p> : null}
      {reading.reused ? <p className="text-12 leading-snug text-ink-3">{t('sources.measured.reused')}</p> : null}
    </div>
  )
}

interface Opened {
  src: string
  name: string
  page: number
}

function Quote({ projectId, citation, name, onOpen }: { projectId: string; citation: Citation; name: string; onOpen: (opened: Opened) => void }) {
  const { t } = useTranslation()
  const open = () => onOpen({ src: pageUrl(projectId, citation.docId, citation.page, tokenPx('sz-help-w'), citation.id), name, page: citation.page })
  return (
    <li className="flex items-start gap-sp-3">
      <PageImage
        src={pageUrl(projectId, citation.docId, citation.page, tokenPx('sz-page-th'), citation.id)}
        label={t('sources.findings.open', { page: citation.page, name })}
        onOpen={open}
        className="w-page-th-ph sm:w-page-th"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-sp-2">
        <span className="flex min-w-0 items-center gap-sp-1 text-12 text-ink-3">
          <Icon name="doc" size="xs" className="flex-none" />
          <span className="truncate" title={name}>
            {name}
          </span>
          <span className="flex-none tabular-nums">{`· ${t('sources.findings.page', { page: citation.page })}`}</span>
        </span>
        <blockquote className="text-13 leading-body text-ink-2 [word-break:auto-phrase]">{t('sources.findings.quote', { text: citation.quote })}</blockquote>
      </div>
    </li>
  )
}

function FindingCard({ projectId, fact, cites, nameOf, onOpen, flat }: {
  projectId: string
  fact: Finding
  cites: Map<string, Citation>
  nameOf: (docId: string) => string
  onOpen: (opened: Opened) => void
  flat: boolean
}) {
  const { t } = useTranslation()
  const quotes = fact.sourceIds.map((id) => cites.get(id)).filter((c): c is Citation => Boolean(c))
  return (
    <li className={flat ? 'flex flex-col gap-sp-3 px-sp-2' : 'flex flex-col gap-sp-4 rounded-xl bg-panel p-sp-4 sm:p-sp-5'}>
      <div className="flex items-start gap-sp-2">
        <span className="mt-sp-0 flex-none text-ok" aria-hidden="true">
          <Icon name="check" size="sm" />
        </span>
        <p className={`min-w-0 leading-snug font-med text-ink [word-break:auto-phrase] ${flat ? 'text-14' : 'text-16'}`}>
          <span className="sr-only">{`${t('sources.step.verified')}: `}</span>
          {fact.text}
        </p>
      </div>
      <ul aria-label={t('sources.findings.quotes', { count: quotes.length })} className="flex flex-col gap-sp-4">
        {quotes.map((citation) => (
          <Quote key={citation.id} projectId={projectId} citation={citation} name={nameOf(citation.docId)} onOpen={onOpen} />
        ))}
      </ul>
    </li>
  )
}

function Dropped({ dropped }: { dropped: DroppedFinding[] }) {
  const { t } = useTranslation()
  return (
    <Disclosure question={t('sources.dropped.title', { count: dropped.length })}>
      <ul className="flex w-full flex-col gap-sp-3">
        {dropped.map((d) => (
          <li key={d.id} className="flex flex-col gap-sp-1">
            <span className="text-13 font-med text-ink">{d.claim || d.title}</span>
            <span className="flex items-start gap-sp-1 text-12 leading-snug text-ink-3">
              <Icon name="close" size="xs" className="mt-sp-0 flex-none" />
              <span className="min-w-0">{d.detail ? `${t(`sources.dropped.reason.${d.reason}`)} — ${d.detail}` : t(`sources.dropped.reason.${d.reason}`)}</span>
            </span>
          </li>
        ))}
      </ul>
    </Disclosure>
  )
}

interface ListProps {
  projectId: string
  view: DocumentsView
  evidence: DocumentEvidence
  flat?: boolean
}

function FindingList({ projectId, view, evidence, flat = false }: ListProps) {
  const { t } = useTranslation()
  const [opened, setOpened] = useState<Opened | null>(null)
  const [shown, setShown] = useState<Opened | null>(null)
  if (opened && opened !== shown) setShown(opened)
  const bigLabel = shown ? t('sources.findings.big', { page: shown.page, name: shown.name }) : ''
  const cites = new Map(evidence.sources.map((c) => [c.id, c]))
  const names = new Map([...view.documents.map((d) => [d.docId, d.name] as const), ...evidence.documents.map((d) => [d.docId, d.name] as const)])
  const nameOf = (docId: string) => names.get(docId) ?? docId
  const facts = evidence.facts

  return (
    <>
      {facts.length > 0 ? (
        <ol className={flat ? 'flex flex-col gap-sp-5' : 'flex flex-col gap-sp-3'}>
          {facts.map((fact) => (
            <FindingCard key={fact.id} projectId={projectId} fact={fact} cites={cites} nameOf={nameOf} onOpen={setOpened} flat={flat} />
          ))}
        </ol>
      ) : (
        <Notice text={t('sources.findings.none')} level="near" />
      )}
      {view.dropped.length > 0 ? <Dropped dropped={view.dropped} /> : null}
      <Lightbox open={opened !== null} onClose={() => setOpened(null)} label={bigLabel}>
        {shown ? (
          <>
            <span className="block aspect-[17/22] w-[min(92vw,calc(82dvh*17/22))] overflow-hidden rounded-lg bg-well">
              <img src={shown.src} alt={bigLabel} className="block size-full object-contain" />
            </span>
            <span className="flex max-w-full items-center gap-sp-2 rounded-pill bg-cap-bg py-sp-1 pr-sp-1 pl-sp-4">
              <span className="min-w-0 truncate text-13 text-on-art">{bigLabel}</span>
              <Button icon="close" tone="art" size="sm" label={t('sources.findings.close')} onClick={() => setOpened(null)} />
            </span>
          </>
        ) : null}
      </Lightbox>
    </>
  )
}

export function EvidenceDoc({ projectId, view, evidence, onSources }: Omit<ListProps, 'flat'> & { onSources: () => void }) {
  const { t } = useTranslation()
  const count = evidence.facts.length
  return (
    <section aria-label={t('sources.findings.title', { count })} className="flex flex-col gap-sp-3">
      <div className="flex min-h-btn-sm items-center gap-sp-2 px-sp-2">
        <h3 className="text-13 font-semi text-ink">{t('sources.findings.title', { count })}</h3>
        <span className="flex-1" />
        <Button icon="book" size="sm" tone="ghost" onClick={onSources}>
          {t('sources.openSources')}
        </Button>
      </div>
      <div className="px-sp-2">
        <Measured view={view} evidence={evidence} quiet />
      </div>
      <FindingList projectId={projectId} view={view} evidence={evidence} flat />
    </section>
  )
}

interface FindingsProps {
  projectId: string
  view: DocumentsView
  evidence: DocumentEvidence
  writing: boolean
  writeError: string | null
  planned: boolean
  onWrite: () => void
}

export function Findings({ projectId, view, evidence, writing, writeError, planned, onWrite }: FindingsProps) {
  const { t } = useTranslation()
  const facts = evidence.facts

  return (
    <section aria-label={t('sources.findings.title', { count: facts.length })} className="flex flex-col gap-sp-5">
      <Measured view={view} evidence={evidence} />
      <div className="flex flex-col gap-sp-3">
        <h2 className="text-16 leading-snug font-semi text-ink">{t('sources.findings.title', { count: facts.length })}</h2>
        <FindingList projectId={projectId} view={view} evidence={evidence} />
      </div>
      <div className="flex flex-col items-start gap-sp-2">
        <Button
          icon={planned ? 'bulb' : 'script'}
          tone="primary"
          size="lg"
          lead={
            writing ? (
              <Spin>
                <Icon name="spinner" size="sm" />
              </Spin>
            ) : undefined
          }
          blocked={facts.length === 0 ? t('sources.findings.none') : undefined}
          disabled={writing}
          onClick={onWrite}
        >
          {planned ? t('sources.toPlan') : t('sources.write')}
        </Button>
        {writeError ? <Notice text={writeError} level="full" icon="warn" alert /> : null}
      </div>
    </section>
  )
}
