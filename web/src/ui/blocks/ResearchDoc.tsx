import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Fact, Research, Source } from '../../types'
import { MAX_MARK_QUOTE, RESEARCH_PLAN_ID } from '@shared/marks'
import { headOf } from '../../lib/marks'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { Markdown, type MarkdownPiece, type MarkdownSource } from '../parts/Markdown'
import { TextArea, TextField } from '../parts/TextField'
import { Grow } from '../parts/motion/Grow'
import { Presence } from '../parts/motion/Presence'
import { PresenceList } from '../parts/motion/PresenceList'
import { TINT } from '../parts/motion/tint'
import { MarkNo, Markable } from './Markable'

interface Draft {
  plan: string
  facts: Fact[]
  sources: Source[]
}

interface ResearchSave {
  facts: Fact[]
  sources: Source[]
  plan: string
}

interface ResearchDocProps {
  research: Research
  onSave: (body: ResearchSave) => void
}

const HEAD = 'flex min-h-btn-sm items-center gap-sp-2 px-sp-2'
const TITLE = 'text-13 font-semi text-ink'
const META = 'text-12 whitespace-nowrap text-ink-3 tabular-nums'
const NUM = 'w-sp-4 flex-none text-right text-12 text-ink-3 tabular-nums'

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

function withScheme(url: string): string {
  const raw = url.trim()
  if (!raw || /^https?:\/\//i.test(raw)) return raw
  return `https://${raw.replace(/^\/+/, '')}`
}

const isVideo = (s: Source) => /(^|\.)(youtube\.com|youtu\.be)$/.test(s.domain || domainOf(s.url))

function draftOf(research: Research): Draft {
  return { plan: research.plan ?? '', facts: research.facts.map((f) => ({ ...f })), sources: research.sources.map((s) => ({ ...s })) }
}

function finish(draft: Draft): ResearchSave {
  const sources = draft.sources
    .map((s) => {
      const url = withScheme(s.url)
      return { ...s, url, title: s.title.trim() || domainOf(url) || url, domain: domainOf(url) || s.domain }
    })
    .filter((s) => s.url)
  const live = new Set(sources.map((s) => s.id))
  const facts = draft.facts
    .map((f) => ({ ...f, text: f.text.trim(), sourceIds: f.sourceIds.filter((id) => live.has(id)) }))
    .filter((f) => f.text)
  return { plan: draft.plan.trim(), facts, sources }
}

function changed(research: Research, next: ResearchSave): boolean {
  if (next.plan !== (research.plan ?? '').trim()) return true
  const facts = (list: readonly Fact[]) => JSON.stringify(list.map((f) => [f.id, f.text.trim(), f.sourceIds]))
  const sources = (list: readonly Source[]) => JSON.stringify(list.map((s) => [s.id, s.url, s.title]))
  return facts(next.facts) !== facts(research.facts) || sources(next.sources) !== sources(research.sources)
}

export function ResearchDoc({ research, onSave }: ResearchDocProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<Draft | null>(null)
  const made = useRef(0)
  const editing = draft !== null
  const facts = draft ? draft.facts : research.facts
  const sources = draft ? draft.sources : research.sources

  const used = new Set(facts.flatMap((f) => f.sourceIds))
  const usedCount = sources.filter((s) => used.has(s.id)).length
  const marks: MarkdownSource[] = research.sources.map((s) => ({ title: s.title || s.domain || s.url, host: s.domain || domainOf(s.url) }))
  const numberOf = new Map(research.sources.map((s, i) => [s.id, i + 1]))
  const refsOf = (f: Fact) =>
    f.sourceIds
      .map((id) => numberOf.get(id))
      .filter((n): n is number => n !== undefined)
      .map((n) => ` [${n}]`)
      .join('')

  const save = () => {
    if (!draft) return
    const next = finish(draft)
    if (changed(research, next)) onSave(next)
    setDraft(null)
  }
  const fresh = (prefix: string) => {
    made.current += 1
    return `${prefix}-new-${made.current}`
  }
  const patch = (fn: (d: Draft) => Draft) => setDraft((d) => (d ? fn(d) : d))
  const setFact = (id: string, change: Partial<Fact>) => patch((d) => ({ ...d, facts: d.facts.map((f) => (f.id === id ? { ...f, ...change } : f)) }))
  const setSource = (id: string, change: Partial<Source>) => patch((d) => ({ ...d, sources: d.sources.map((s) => (s.id === id ? { ...s, ...change } : s)) }))
  const cite = (fact: Fact, sourceId: string) =>
    setFact(fact.id, { sourceIds: fact.sourceIds.includes(sourceId) ? fact.sourceIds.filter((x) => x !== sourceId) : [...fact.sourceIds, sourceId] })
  const dropSource = (id: string) =>
    patch((d) => ({ ...d, sources: d.sources.filter((s) => s.id !== id), facts: d.facts.map((f) => ({ ...f, sourceIds: f.sourceIds.filter((x) => x !== id) })) }))

  const plan = research.plan?.trim()
  const warnings = research.warnings?.filter((w) => w.trim()) ?? []

  const planPiece = ({ tag, span, text, className, children }: MarkdownPiece) => (
    <Markable
      as={tag}
      target={{ kind: 'text', doc: 'research', itemId: RESEARCH_PLAN_ID, start: span.start, end: span.end, quote: (research.plan ?? '').slice(span.start, span.end).slice(0, MAX_MARK_QUOTE) }}
      label={headOf(text)}
      className={`${className} rounded-xs ${TINT}`}
    >
      {children}
    </Markable>
  )

  const factRow = (f: Fact, i: number) => (
    <Markable
      key={f.id}
      target={{ kind: 'row', doc: 'research', table: 'facts', rowId: f.id }}
      label={t('mark.fact', { n: i + 1, text: headOf(f.text) })}
      className={`flex items-start gap-sp-2 rounded-md px-sp-2 py-sp-1 hover:bg-hover ${TINT}`}
    >
      <span className={`${NUM} flex items-center justify-end gap-sp-1 pt-sp-0`}>
        <MarkNo />
        {i + 1}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-sp-1">
        <Markdown text={`${f.text}${refsOf(f)}`} sources={marks} size="lg" />
        {f.unverified ? (
          <span className="flex items-start gap-sp-1 text-12 leading-snug text-ink-2">
            <Icon name="question" size="xs" className="mt-sp-0 flex-none" />
            <span className="min-w-0 break-words">{f.unverifiedReason ? t('planDocs.research.unverifiedWhy', { why: f.unverifiedReason }) : t('planDocs.research.unverified')}</span>
          </span>
        ) : null}
        {f.quote?.trim() ? <Markdown text={`> ${f.quote.trim().replace(/\s*\n\s*/g, ' ')}`} sources={marks} /> : null}
      </div>
    </Markable>
  )

  const factEdit = (f: Fact, i: number, d: Draft) => {
    const name = t('planDocs.research.fact', { n: i + 1 })
    const before = research.facts.find((x) => x.id === f.id)
    return (
      <div className="flex items-start gap-sp-2">
        <span className={`${NUM} pt-sp-2`}>{i + 1}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-sp-1">
          <TextArea label={name} value={f.text} onChange={(text) => setFact(f.id, { text })} rows={2} />
          {before?.unverified && before.text === f.text ? (
            <span className="flex items-center gap-sp-1 text-12 text-ink-2">
              <Icon name="question" size="xs" className="flex-none" />
              <span>{t('planDocs.research.unverified')}</span>
            </span>
          ) : null}
          {d.sources.length > 0 ? (
            <div role="group" aria-label={t('planDocs.research.cite', { name })} className="flex flex-wrap gap-sp-1">
              {d.sources.map((s, k) => {
                const on = f.sourceIds.includes(s.id)
                return (
                  <Button key={s.id} variant="tag" icon={on ? 'check' : 'link'} pressed={on} tip={s.title || s.url} onClick={() => cite(f, s.id)}>
                    {k + 1}
                  </Button>
                )
              })}
            </div>
          ) : null}
        </div>
        <Button icon="trash" size="sm" tone="ghost" label={t('planDocs.research.removeFact', { name })} onClick={() => patch((x) => ({ ...x, facts: x.facts.filter((y) => y.id !== f.id) }))} />
      </div>
    )
  }

  const sourceRow = (s: Source, i: number) => {
    const title = s.title || s.domain || s.url
    return (
      <Markable
        key={s.id}
        target={{ kind: 'source', sourceId: s.id }}
        label={t('mark.source', { n: i + 1, text: headOf(title) })}
        className={`flex min-h-btn items-center gap-sp-2 rounded-md px-sp-2 py-sp-1 hover:bg-hover ${TINT}`}
      >
        <span className={`${NUM} flex items-center justify-end gap-sp-1`}>
          <MarkNo />
          {i + 1}
        </span>
        <Icon name={isVideo(s) ? 'youtube' : 'globe'} size="sm" className="flex-none text-ink-3" />
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-sp-2">
          <a href={s.url} target="_blank" rel="noopener noreferrer" className={`min-w-0 text-13 font-med break-words hover:underline ${used.has(s.id) ? 'text-ink' : 'text-ink-3'}`}>
            {title}
          </a>
          <span className="ml-auto text-11 whitespace-nowrap text-ink-3">{s.domain || domainOf(s.url)}</span>
        </span>
      </Markable>
    )
  }

  const sourceEdit = (s: Source, i: number) => {
    const name = t('planDocs.research.source', { n: i + 1 })
    return (
      <div className="flex items-start gap-sp-2">
        <span className={`${NUM} pt-sp-3`}>{i + 1}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-sp-1">
          <TextField label={t('planDocs.research.sourceTitle', { name })} placeholder={t('planDocs.research.sourceTitleHint')} value={s.title} onChange={(title) => setSource(s.id, { title })} className="w-full" />
          <TextField type="url" inputMode="url" label={t('planDocs.research.sourceUrl', { name })} placeholder="https://" value={s.url} onChange={(url) => setSource(s.id, { url })} className="w-full" />
        </div>
        <Button icon="trash" size="sm" tone="ghost" label={t('planDocs.research.removeSource', { name })} onClick={() => dropSource(s.id)} />
      </div>
    )
  }

  const addFact = () => {
    const id = fresh('f')
    patch((d) => ({ ...d, facts: [...d.facts, { id, text: '', sourceIds: [] }] }))
  }
  const addSource = () => {
    const id = fresh('src')
    patch((d) => ({ ...d, sources: [...d.sources, { id, url: '', title: '', domain: '', fetchedAt: new Date().toISOString(), excerpt: '' }] }))
  }

  return (
    <>
      <div className={HEAD}>
        <h3 className={TITLE}>{t('planDocs.research.title')}</h3>
        <span className="flex-1" />
        <Button icon="pencil" size="sm" label={t('planDocs.research.edit')} pressed={editing} onClick={() => setDraft(editing ? null : draftOf(research))} />
      </div>
      <Grow>
        <div className="flex flex-col gap-sp-3">
          {draft ? (
            <div className="flex flex-col gap-sp-1 px-sp-2">
              <TextArea label={t('planDocs.research.plan')} placeholder={t('planDocs.research.plan')} value={draft.plan} onChange={(p) => patch((d) => ({ ...d, plan: p }))} rows={4} />
            </div>
          ) : plan ? (
            <div className="px-sp-2">
              <Markdown text={research.plan ?? ''} sources={marks} size="lg" piece={planPiece} lead={<MarkNo className="mr-sp-1 align-text-top" />} />
            </div>
          ) : null}
          {facts.length > 0 || draft ? (
            <div className="flex flex-col gap-sp-1">
              <h4 className={`${HEAD} ${META}`}>{t('planDocs.research.facts', { n: facts.length })}</h4>
              <PresenceList
                className="flex flex-col gap-sp-1"
                items={facts.map((f, i) => ({ key: f.id, node: draft ? factEdit(f, i, draft) : factRow(f, i) }))}
              />
              <Presence show={editing}>
                <div className="px-sp-2">
                  <Button icon="plus" size="sm" tone="ghost" onClick={addFact}>
                    {t('planDocs.research.addFact')}
                  </Button>
                </div>
              </Presence>
            </div>
          ) : null}
          {warnings.length > 0 ? (
            <div className="flex flex-col gap-sp-1 px-sp-2">
              <h4 className={`flex items-center gap-sp-1 ${META}`}>
                <Icon name="info" size="xs" />
                {t('planDocs.research.warnings')}
              </h4>
              <Markdown text={warnings.map((w) => `- ${w.replace(/\s*\n\s*/g, ' ')}`).join('\n')} />
            </div>
          ) : null}
        </div>
      </Grow>
      <Presence show={editing}>
        <div className="flex flex-wrap items-center justify-end gap-sp-2 px-sp-2">
          <span className="flex min-w-0 flex-1 items-center gap-sp-1 text-11 text-ink-3">
            <Icon name="info" size="xs" className="flex-none" />
            <span className="min-w-0">{t('planDocs.research.hint')}</span>
          </span>
          <Button icon="close" size="sm" tone="ghost" onClick={() => setDraft(null)}>
            {t('planDocs.brief.cancel')}
          </Button>
          <Button icon="check" size="sm" tone="primary" onClick={save}>
            {t('planDocs.brief.save')}
          </Button>
        </div>
      </Presence>

      <div className="mt-sp-4 flex flex-col gap-sp-1">
        <div className={HEAD}>
          <h3 className={TITLE}>{t('planDocs.research.sources')}</h3>
          <span className={META}>{t('planDocs.research.used', { n: usedCount, total: research.sources.length })}</span>
        </div>
        <Grow>
          <PresenceList
            className="flex flex-col gap-sp-1"
            items={sources.map((s, i) => ({ key: s.id, node: draft ? sourceEdit(s, i) : sourceRow(s, i) }))}
          />
        </Grow>
        <Presence show={editing}>
          <div className="px-sp-2">
            <Button icon="plus" size="sm" tone="ghost" onClick={addSource}>
              {t('planDocs.research.addSource')}
            </Button>
          </div>
        </Presence>
      </div>
    </>
  )
}
