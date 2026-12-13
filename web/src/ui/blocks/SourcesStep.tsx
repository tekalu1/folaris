import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentsView } from '@shared/types'
import type { DocumentsState } from '../../lib/useDocuments'
import { Icon } from '../parts/Icon'
import { StatusLine } from './StatusLine'
import { BundleDocs, BundleTotals } from './sources/Bundle'
import { Findings } from './sources/Findings'
import { ReadingSteps } from './sources/ReadingSteps'

interface SourcesStepProps {
  projectId: string
  docs: DocumentsState
  narrow: boolean
  onWrite: () => void
  writing: boolean
  writeError: string | null
  planned: boolean
}

function showsFindings(view: DocumentsView | null): view is DocumentsView & { evidence: NonNullable<DocumentsView['evidence']> } {
  return !!view && view.reading.status === 'verified' && !view.stale && !!view.evidence
}

function readingShown(view: DocumentsView | null): boolean {
  if (!view) return false
  const status = view.reading.status
  return status === 'reading' || status === 'verifying' || status === 'failed' || status === 'verified'
}

export function SourcesStep({ projectId, docs, narrow, onWrite, writing, writeError, planned }: SourcesStepProps) {
  const { t } = useTranslation()
  const view = docs.view
  const [question, setQuestion] = useState('')
  const [seeded, setSeeded] = useState(false)
  useEffect(() => {
    if (seeded || !view) return
    setSeeded(true)
    if ('question' in view.reading && view.reading.question) setQuestion(view.reading.question)
  }, [seeded, view])

  const lines: ReactNode[] = []
  if (view?.mode === 'fake') {
    lines.push(
      <p key="sample" className="flex flex-wrap items-center gap-x-sp-3 gap-y-sp-1">
        <span className="inline-flex flex-none items-center gap-sp-1 rounded-pill bg-raised px-sp-2 py-sp-0 text-12 font-med text-ink-2">
          <Icon name="info" size="xs" />
          {t('sources.sample')}
        </span>
        <span className="text-12 leading-snug text-ink-3">{t('sources.sampleNote')}</span>
      </p>,
    )
  }
  if (docs.loadError) {
    lines.push(<StatusLine key="load" error text={t('sources.loadFailed', { reason: docs.loadError })} onRetry={() => void docs.reload()} />)
  }
  if (docs.error) lines.push(<StatusLine key="error" error text={docs.error} onClose={() => docs.setError(null)} />)

  const totals = <BundleTotals view={view} compact={narrow} />
  const bundle = <BundleDocs docs={docs} question={question} onQuestion={setQuestion} />
  const side = showsFindings(view) ? (
    <Findings projectId={projectId} view={view} evidence={view.evidence} writing={writing} writeError={writeError} planned={planned} onWrite={onWrite} />
  ) : (
    <ReadingSteps view={view} cancelling={docs.cancelling} onCancel={() => void docs.cancel()} />
  )

  if (narrow) {
    const first = readingShown(view)
    return (
      <div className="flex flex-col gap-sp-6 px-sp-4 pt-sp-5 pb-sp-8">
        {lines.length > 0 ? <div className="flex flex-col gap-sp-2">{lines}</div> : null}
        {totals}
        {first ? side : null}
        {bundle}
        {first ? null : side}
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-docs-col flex-col gap-sp-5 px-sp-7 pt-sp-6 pb-sp-8">
      {lines.length > 0 ? <div className="flex flex-col gap-sp-2">{lines}</div> : null}
      <div className="flex items-start gap-sp-7">
        <div className="flex w-panel flex-none flex-col gap-sp-6">
          {totals}
          {bundle}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">{side}</div>
      </div>
    </div>
  )
}
