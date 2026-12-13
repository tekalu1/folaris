import { QUESTION_LIMIT } from '@shared/docs-contract'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentEntry, DocumentsView } from '@shared/types'
import { TOKEN_LIMIT, compactNumber, fullNumber, readBlockOf, usageLevelOf, type ReadBlock } from '../../../lib/bundle'
import type { DocumentsState, PendingUpload } from '../../../lib/useDocuments'
import { Button } from '../../parts/Button'
import { DropArea } from '../../parts/DropArea'
import { FilePicker } from '../../parts/FilePicker'
import { Icon } from '../../parts/Icon'
import { Notice } from '../../parts/Notice'
import { TextField } from '../../parts/TextField'
import { Fill } from '../../parts/motion/Fill'
import { PresenceList } from '../../parts/motion/PresenceList'
import { Spin } from '../../parts/motion/Spin'

// i18n-dynamic: sources.blocked.


const PDF_TYPES = 'application/pdf,.pdf'

export function BundleTotals({ view, compact }: { view: DocumentsView | null; compact: boolean }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const size = compact ? 'text-28' : 'text-40'
  if (!view) {
    return (
      <div aria-busy="true" className="flex flex-col gap-sp-3">
        <p className={`self-start rounded-md bg-well font-display leading-tight text-transparent ${size}`}>{t('sources.pages', { count: 0, n: '0000' })}</p>
        <span className="block h-bar rounded-pill bg-line" />
        <span className="h-[1lh] w-2/3 rounded-sm bg-well text-12" />
      </div>
    )
  }
  const empty = view.documents.length === 0
  const level = usageLevelOf(view.estimatedTokens)
  const over = level === 'full'
  return (
    <div className="flex flex-col gap-sp-3">
      <p className={`flex flex-wrap items-baseline gap-x-sp-3 font-display leading-tight tracking-display ${size} ${empty ? 'text-ink-3' : 'text-ink'}`}>
        <span className="tabular-nums">{t('sources.pages', { count: view.pages, n: fullNumber(view.pages, lang) })}</span>
        <span aria-hidden="true" className="text-ink-4">
          ·
        </span>
        <span className="tabular-nums">{t('sources.tokens', { n: compactNumber(view.estimatedTokens, lang) })}</span>
      </p>
      <Fill share={view.estimatedTokens / TOKEN_LIMIT} meter={level} label={t('sources.limit.label')} />
      <p className={`text-12 leading-snug ${over ? 'text-danger' : 'text-ink-3'}`}>
        {over
          ? t('sources.limit.over', { over: compactNumber(view.estimatedTokens - TOKEN_LIMIT, lang), limit: compactNumber(TOKEN_LIMIT, lang) })
          : t('sources.limit.fits', { limit: compactNumber(TOKEN_LIMIT, lang) })}
      </p>
    </div>
  )
}

function DocRow({ doc, locked, onRemove }: { doc: DocumentEntry; locked: string | undefined; onRemove: () => void }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const pages = doc.info?.pageCount ?? doc.total
  const blocked = doc.status === 'extracting' ? t('sources.doc.waitExtract') : locked
  return (
    <div className="flex items-start gap-sp-3 rounded-md px-sp-3 py-sp-2">
      <span className={`mt-sp-0 flex-none ${doc.status === 'failed' ? 'text-danger' : 'text-ink-3'}`}>
        <Icon name={doc.status === 'failed' ? 'warn' : 'doc'} size="sm" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-sp-1">
        <span className="truncate text-13 font-med text-ink" title={doc.name}>
          {doc.name}
        </span>
        {doc.status === 'extracting' ? (
          <>
            <span className="text-12 text-ink-3 tabular-nums">
              {doc.total > 0 ? t('sources.doc.extracting', { done: doc.done, total: doc.total }) : t('sources.doc.opening')}
            </span>
            <Fill share={doc.total > 0 ? doc.done / doc.total : 0} label={t('sources.doc.extractLabel', { name: doc.name })} />
          </>
        ) : doc.status === 'failed' ? (
          <span className="text-12 leading-snug text-danger">{doc.error ?? t('sources.doc.failed')}</span>
        ) : (
          <span className="text-12 text-ink-3 tabular-nums">
            {`${t('sources.pages', { count: pages, n: fullNumber(pages, lang) })} · ${t('sources.tokens', { n: compactNumber(doc.estimatedTokens ?? 0, lang) })}`}
          </span>
        )}
      </div>
      <Button icon="trash" size="sm" tone="ghost" label={t('sources.doc.remove', { name: doc.name })} blocked={blocked} onClick={onRemove} />
    </div>
  )
}

function UploadRow({ upload, onDismiss }: { upload: PendingUpload; onDismiss: () => void }) {
  const { t } = useTranslation()
  const share = upload.size > 0 ? upload.sent / upload.size : 0
  return (
    <div className="flex items-start gap-sp-3 rounded-md px-sp-3 py-sp-2">
      <span className={`mt-sp-0 flex-none ${upload.error ? 'text-danger' : 'text-ink-3'}`}>
        <Icon name={upload.error ? 'warn' : 'upload'} size="sm" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-sp-1">
        <span className="truncate text-13 font-med text-ink" title={upload.name}>
          {upload.name}
        </span>
        {upload.error ? (
          <span className="text-12 leading-snug text-danger">{t('sources.doc.uploadFailed', { reason: upload.error })}</span>
        ) : (
          <>
            <span className="text-12 text-ink-3 tabular-nums">{t('sources.doc.uploading', { share: Math.floor(share * 100) })}</span>
            <Fill share={share} label={t('sources.doc.uploadLabel', { name: upload.name })} />
          </>
        )}
      </div>
      {upload.error ? <Button icon="close" size="sm" tone="ghost" label={t('sources.doc.dismiss', { name: upload.name })} onClick={onDismiss} /> : null}
    </div>
  )
}

function blockText(t: (key: string) => string, block: ReadBlock | null): string | undefined {
  if (!block || block === 'reading') return undefined
  return t(`sources.blocked.${block}`)
}

export function BundleDocs({ docs, question, onQuestion }: { docs: DocumentsState; question: string; onQuestion: (value: string) => void }) {
  const { t } = useTranslation()
  const [skipped, setSkipped] = useState(0)
  const view = docs.view
  const reading = view?.reading.status === 'reading' || view?.reading.status === 'verifying'
  const uploading = docs.uploads.some((u) => !u.error)
  const block = readBlockOf(view, uploading)
  const blocked = blockText(t, block)
  const locked = reading ? t('sources.doc.waitRead') : undefined
  const empty = !view || (view.documents.length === 0 && docs.uploads.length === 0)
  const done = view?.reading.status === 'verified' && !view.stale

  const take = (files: File[]) => setSkipped(docs.add(files))

  const rows = [
    ...(view?.documents ?? []).map((doc) => ({
      key: doc.docId,
      node: <DocRow doc={doc} locked={locked} onRemove={() => void docs.remove(doc.docId)} />,
    })),
    ...docs.uploads.map((upload) => ({ key: upload.key, node: <UploadRow upload={upload} onDismiss={() => docs.dismissUpload(upload.key)} /> })),
  ]

  return (
    <div className="flex flex-col gap-sp-4">
      {rows.length > 0 ? (
        <section aria-label={t('sources.docsLabel')} className="rounded-lg bg-panel p-sp-1">
          <PresenceList items={rows} className="flex flex-col" />
        </section>
      ) : null}
      <DropArea
        tone="pick"
        disabled={reading}
        onFiles={take}
        className={`flex rounded-lg ${empty ? 'flex-col items-center gap-sp-3 px-sp-5 py-sp-7 text-center' : 'flex-wrap items-center gap-sp-3 px-sp-4 py-sp-3'}`}
      >
        <span className="flex-none">
          <Icon name="upload" size={empty ? 'lg' : 'sm'} />
        </span>
        <span className={`flex min-w-0 flex-col gap-sp-1 ${empty ? 'items-center' : 'flex-1'}`}>
          <span className={empty ? 'text-16 font-med text-ink' : 'text-13 text-ink-2'}>{empty ? t('sources.empty.title') : t('sources.drop')}</span>
          {empty ? <span className="max-w-ch-col text-13 leading-snug text-ink-3">{t('sources.empty.sub')}</span> : null}
        </span>
        <FilePicker label={t('sources.pick')} icon="upload" accept={PDF_TYPES} onPick={take} disabled={reading}>
          {t('sources.pick')}
        </FilePicker>
      </DropArea>
      {skipped > 0 ? <Notice text={t('sources.notPdf', { count: skipped })} level="near" /> : null}
      <TextField
        label={t('sources.focus.label')}
        labelShown
        value={question}
        onChange={onQuestion}
        placeholder={t('sources.focus.placeholder')}
        maxLength={QUESTION_LIMIT}
        disabled={reading}
      />
      <div className="flex flex-col items-start gap-sp-2">
        <Button
          icon="layers"
          tone={done ? 'plain' : 'primary'}
          size={done ? 'md' : 'lg'}
          lead={
            docs.starting ? (
              <Spin>
                <Icon name="spinner" size="sm" />
              </Spin>
            ) : undefined
          }
          blocked={block ? (blocked ?? t('sources.blocked.reading')) : undefined}
          disabled={docs.starting}
          onClick={() => void docs.start(question)}
        >
          {done ? t('sources.readAgain') : t('sources.read')}
        </Button>
        {blocked ? <p className="text-12 leading-snug text-ink-3">{blocked}</p> : null}
      </div>
    </div>
  )
}
