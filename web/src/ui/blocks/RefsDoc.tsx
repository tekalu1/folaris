import { plannedSceneCount, type ReferencePolicyInput } from '../../lib/reference-policy'
import { useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { extensionOf } from '@shared/attachments'
import { CODROPS_HUB, MAX_TAGS_PER_REFERENCE, MAX_TAG_LENGTH, allReferenceTags, isReferenceUrl, normalizeTagName, referenceTags } from '@shared/references'
import type { BriefBody, MarkTarget, Reference } from '../../types'
import { fileUrl, thumbUrl, type ReferenceInput } from '../../lib/api'
import { clockLabel } from '../../lib/format'
import { sameSpot, useMarks } from '../../lib/marks'
import { SourceRefusal, UPLOAD_RULES, projectSources, type SourceItem } from '../../lib/sources'
import { Button } from '../parts/Button'
import { DropArea } from '../parts/DropArea'
import { Icon, type IconName } from '../parts/Icon'
import { TagChip } from '../parts/Pill'
import { RefCard, type RefSource } from '../parts/RefCard'
import { Segmented } from '../parts/Segmented'
import { TextField } from '../parts/TextField'
import { Grow } from '../parts/motion/Grow'
import { Presence } from '../parts/motion/Presence'
import { PresenceList } from '../parts/motion/PresenceList'
import { Spin } from '../parts/motion/Spin'
import { MarkNo, Markable } from './Markable'
import { SourcePicker } from './SourcePicker'
import { PlanSummary, ReferenceStatus } from './ReferencePlan'
import { ReferenceScript } from './ReferenceScript'
import type { LayoutEdit } from '../../lib/reference-layout'

// i18n-dynamic: refs.site.
// i18n-dynamic: refs.addKind.

type AddKind = 'image' | 'video' | 'url'
const ADD_ICON: Record<AddKind, IconName> = { image: 'image', video: 'film', url: 'link' }

const CARD_PX = 256

function sourceOf(ref: Reference): { source: RefSource; key: string } {
  if (ref.kind === 'url') {
    const site = ref.site ?? 'web'
    if (site === 'design') return { source: 'design', key: ref.host === CODROPS_HUB ? 'codrops' : 'design' }
    return { source: site, key: site }
  }
  if (ref.url && ref.site === 'youtube') return { source: 'youtube', key: 'youtube' }
  return { source: ref.kind, key: ref.kind }
}

function inputOf(item: SourceItem): ReferenceInput | null {
  const { ref } = item
  if (ref.type === 'attachment') return { attachmentId: ref.attachment.id, ...(item.durationSec ? { durationSec: item.durationSec } : {}) }
  if (ref.type === 'clip') return { clipId: ref.clip.id }
  if (ref.type !== 'candidate' || (item.kind !== 'image' && item.kind !== 'video')) return null
  const c = ref.candidate
  const preview = c.previewUrl ?? (item.kind === 'image' ? c.url : undefined)
  return {
    url: c.sourceUrl || c.url,
    kind: item.kind,
    title: c.title,
    ...(preview && isReferenceUrl(preview) ? { preview } : {}),
    ...(c.durationSec ? { durationSec: c.durationSec } : {}),
  }
}

function fileKind(file: File): 'image' | 'video' | null {
  const ext = extensionOf(file.name)
  if (UPLOAD_RULES.image.ext.includes(ext)) return 'image'
  if (UPLOAD_RULES.video.ext.includes(ext)) return 'video'
  return null
}

interface RefsDocProps {
  busy: Set<string>
  errors: Set<string>
  onAnalyze: (id: string, action: 'read' | 'retry') => void
  onPolicies: (id: string, policies: ReferencePolicyInput[]) => Promise<boolean>
  onCorrect: (id: string, edit: LayoutEdit) => Promise<boolean>
  onEditPlan: () => void
  projectId: string
  brief?: BriefBody
  narrow: boolean
  onAdd: (input: ReferenceInput) => Promise<boolean>
  onRemove: (refId: string) => void
  onTags: (refId: string, tags: string[]) => void
  finding?: boolean
}

const sameWord = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function missedOf(brief: BriefBody): boolean {
  const last = brief.refsFind
  if (!last || last.added > 0) return false
  return !(brief.references ?? []).some((ref) => ref.at > last.at)
}

export function RefsDoc({ projectId, brief, narrow, onAdd, onRemove, onTags, finding = false, busy, errors, onAnalyze, onCorrect, onPolicies, onEditPlan }: RefsDocProps) {
  const [viewing, setViewing] = useState<string>()
  const { t } = useTranslation()
  const board = useMarks()
  const sources = useMemo(() => projectSources(projectId, brief?.format), [projectId, brief?.format])
  const [picking, setPicking] = useState(false)
  const [kind, setKind] = useState<AddKind>('image')
  const [link, setLink] = useState('')
  const [sending, setSending] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const [filter, setFilter] = useState<string | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  if (!brief) return null

  const refs = brief.references ?? []
  const item = refs.find(ref => ref.id === viewing)
  if (item?.analysis?.scenes.length) return (
    <ReferenceScript item={item} narrow={narrow} onClose={() => setViewing(undefined)}
      file={item.file ? fileUrl(projectId, item.file) : undefined}
      targetCount={plannedSceneCount(brief.targetSec)} onPolicies={list => onPolicies(item.id, list)}
      onSave={edit => onCorrect(item.id, edit)} />
  )
  const shown = [...refs.filter((r) => r.by === 'user'), ...refs.filter((r) => r.by === 'ai')]
  const byAi = refs.length - refs.filter((r) => r.by === 'user').length
  const words = allReferenceTags(refs)
  const active = filter !== null && words.some((w) => sameWord(w, filter)) ? filter : null
  const countOf = (word: string) => refs.filter((r) => referenceTags(r).some((x) => sameWord(x.name, word))).length
  const missed = !finding && missedOf(brief)

  const add = async (input: ReferenceInput) => {
    setProblem(null)
    return onAdd(input)
  }
  const addLinks = (urls: string[]) => {
    for (const url of urls) void add({ url })
  }
  const addFiles = async (files: File[]) => {
    setProblem(null)
    for (const file of files) {
      const as = fileKind(file)
      if (!as) {
        setProblem(t('source.refuse.type'))
        continue
      }
      setSending((n) => n + 1)
      try {
        const item = await sources.upload(as, file, () => undefined)
        const input = inputOf(item)
        if (input) await onAdd(input)
      } catch (err) {
        if (err instanceof SourceRefusal) setProblem(t(`source.refuse.${err.reason}`, { mb: UPLOAD_RULES[as].maxMb }))
        else setProblem(err instanceof Error && err.message ? err.message : t('source.failed'))
      } finally {
        setSending((n) => n - 1)
      }
    }
  }
  const pick = async (item: SourceItem) => {
    const input = inputOf(item)
    if (input && (await add(input))) setPicking(false)
  }
  const submitLink = async (e: FormEvent) => {
    e.preventDefault()
    const url = link.trim()
    if (!isReferenceUrl(url)) {
      setProblem(t('refs.badUrl'))
      return
    }
    if (await add({ url })) setLink('')
  }
  const addWords = (ref: Reference, raw: string) => {
    const names = referenceTags(ref).map((x) => x.name)
    const next = [...names]
    for (const part of raw.split(/[,、]/)) {
      const word = normalizeTagName(part)
      if (word && !next.some((x) => sameWord(x, word))) next.push(word)
    }
    if (next.length > names.length) onTags(ref.id, next.slice(0, MAX_TAGS_PER_REFERENCE))
  }
  const dropWord = (ref: Reference, word: string) => {
    onTags(
      ref.id,
      referenceTags(ref)
        .map((x) => x.name)
        .filter((x) => x !== word),
    )
  }
  const closeInput = () => {
    setAdding(null)
    setDraft('')
  }
  const typed = (ref: Reference, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      closeInput()
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      addWords(ref, draft)
      setDraft('')
    }
  }
  const tagsOf = (ref: Reference) => {
    const list = referenceTags(ref)
    const items = list.map((x) => ({
      key: `t:${x.name}`,
      node: (
        <TagChip
          by={x.by}
          label={t(x.by === 'ai' ? 'refs.tagAi' : 'refs.tagMine', { tag: x.name })}
          removeLabel={t('refs.tagRemove', { tag: x.name })}
          onRemove={() => dropWord(ref, x.name)}
        >
          {x.name}
        </TagChip>
      ),
    }))
    if (adding === ref.id) {
      items.push({
        key: 'add',
        node: (
          <TextField
            bare
            autoFocus
            label={t('refs.tagInput')}
            placeholder={t('refs.tagHint')}
            maxLength={MAX_TAG_LENGTH}
            value={draft}
            onChange={setDraft}
            onKeyDown={(e) => typed(ref, e)}
            onBlur={() => {
              addWords(ref, draft)
              closeInput()
            }}
            className="w-36"
          />
        ),
      })
    } else if (list.length < MAX_TAGS_PER_REFERENCE) {
      items.push({
        key: 'add',
        node: (
          <Button
            icon="plus"
            size="sm"
            tone="ghost"
            label={t('refs.tagAdd', { name: ref.title })}
            onClick={() => {
              setDraft('')
              setAdding(ref.id)
            }}
          />
        ),
      })
    }
    return <PresenceList className="flex min-w-0 flex-wrap items-center gap-sp-1" itemClassName="max-w-full min-w-0" items={items} />
  }

  const target = (refId: string): MarkTarget => ({ kind: 'reference', refId })
  const marked = (refId: string) => Boolean(board?.find((spot) => sameSpot(spot, target(refId))))
  const card = (ref: Reference) => {
    const { source, key } = sourceOf(ref)
    let picture = ref.preview
    let video: string | undefined
    if (!picture && ref.file) {
      if (ref.kind === 'image') picture = thumbUrl(projectId, ref.file, CARD_PX)
      else video = fileUrl(projectId, ref.file)
    }
    return (
      <Markable target={target(ref.id)} label={t('mark.kv', { name: t('planDocs.tab.refs'), value: ref.title })} className="min-w-0 rounded-md">
        <RefCard
          title={ref.title}
          source={source}
          sourceText={t(`refs.site.${key}`)}
          href={ref.url}
          picture={picture}
          video={video}
          duration={ref.durationSec ? clockLabel(ref.durationSec) : undefined}
          playable={ref.kind === 'video'}
          by={ref.by}
          tags={<>
            {tagsOf(ref)}
            <ReferenceStatus
              item={ref}
              onView={() => setViewing(ref.id)}
              requestFailed={errors.has(ref.id)}
              busy={busy.has(ref.id) || (busy.has('plan') && !!ref.planId && ref.planId === brief.referencePlan?.id)}
              onRead={() => onAnalyze(ref.id, ref.analysis ? 'retry' : 'read')}
              onRemove={() => onRemove(ref.id)}
              onUpload={addFiles}
            />
          </>}
          host={ref.host}
          selected={marked(ref.id)}
          dim={active !== null && !referenceTags(ref).some((x) => sameWord(x.name, active))}
          mark={<MarkNo />}
          onRemove={() => onRemove(ref.id)}
        />
      </Markable>
    )
  }

  let status = null
  if (sending > 0) {
    status = (
      <span key="sending" className="flex items-center gap-sp-1 text-11 whitespace-nowrap text-ink-3">
        <Spin>
          <Icon name="spinner" size="xs" />
        </Spin>
        <span>{t('refs.sending')}</span>
      </span>
    )
  } else if (finding) {
    status = (
      <span key="finding" role="status" className="flex items-center gap-sp-1 text-11 whitespace-nowrap text-ai">
        <Spin>
          <Icon name="spinner" size="xs" />
        </Spin>
        <span>{t('refs.finding')}</span>
      </span>
    )
  } else if (byAi > 0) {
    status = (
      <span key="ai" className="flex items-center gap-sp-1 text-11 whitespace-nowrap text-ink-3 tabular-nums">
        <Icon name="sparkle" size="xs" className="text-ai" />
        <span>{t('refs.byAi', { n: byAi })}</span>
      </span>
    )
  }

  const grid = narrow ? 'grid-cols-[repeat(auto-fill,minmax(var(--sz-ref-min-ph),1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(var(--sz-ref-min),1fr))]'
  return (
    <div className="flex min-w-0 flex-col gap-sp-2">
      {brief.referencePlan && <PlanSummary plan={brief.referencePlan} busy={busy.has('plan')} onEdit={onEditPlan} />}
      <div className="flex min-h-btn-sm flex-wrap items-center gap-sp-2 px-sp-2">
        <div role="group" aria-label={t('refs.filter')} className="min-w-0">
          <PresenceList
            className="flex min-w-0 flex-wrap gap-sp-1"
            items={
              words.length === 0
                ? []
                : [
                    {
                      key: 'all',
                      node: (
                        <Button variant="tag" icon="layers" pressed={active === null} onClick={() => setFilter(null)}>
                          <span className="inline-flex items-center gap-sp-1">
                            <span>{t('refs.all')}</span>
                            <span className="tabular-nums">{refs.length}</span>
                          </span>
                        </Button>
                      ),
                    },
                    ...words.map((word) => ({
                      key: `w:${word}`,
                      node: (
                        <Button variant="tag" icon="tag" pressed={active !== null && sameWord(active, word)} onClick={() => setFilter(active !== null && sameWord(active, word) ? null : word)}>
                          <span className="inline-flex items-center gap-sp-1">
                            <span>{word}</span>
                            <span className="tabular-nums">{countOf(word)}</span>
                          </span>
                        </Button>
                      ),
                    })),
                  ]
            }
          />
        </div>
        <span className="flex-1" />
        <Presence show={Boolean(status)} kind="fade">
          {status}
        </Presence>
        <Button icon="plus" size="sm" pressed={picking} onClick={() => setPicking((on) => !on)}>
          {t('refs.add')}
        </Button>
      </div>
      <Grow>
        <Presence show={picking}>
          <div className="flex min-w-0 flex-col gap-sp-2 rounded-md bg-raised p-sp-3">
            <div className="self-start">
              <Segmented
                label={t('refs.kind')}
                items={(['image', 'video', 'url'] as const).map((value) => ({ value, icon: ADD_ICON[value], text: t(`refs.addKind.${value}`) }))}
                value={kind}
                onChange={(next) => {
                  setKind(next)
                  setProblem(null)
                }}
              />
            </div>
            {kind === 'url' ? (
              <form onSubmit={(e) => void submitLink(e)} className="flex min-w-0 items-center gap-sp-2">
                <TextField type="url" lead="link" label={t('refs.url')} placeholder={t('refs.urlHint')} value={link} onChange={setLink} className="min-w-0 flex-1" />
                <Button icon="plus" size="sm" tone="primary" type="submit" disabled={!link.trim()}>
                  {t('refs.put')}
                </Button>
              </form>
            ) : (
              <SourcePicker kind={kind} sources={sources} onPick={(item) => void pick(item)} defaultQuery={brief.title} />
            )}
          </div>
        </Presence>
      </Grow>
      <Presence show={Boolean(problem)} kind="fade">
        <div className="flex items-center gap-sp-2 px-sp-2 text-12 text-ink-3">
          <Icon name="info" size="sm" />
          <span className="min-w-0 break-words">{problem}</span>
        </div>
      </Presence>
      <Presence show={missed} kind="fade">
        <div role="status" className="flex items-center gap-sp-2 px-sp-2 text-12 text-ink-3">
          <Icon name="search" size="sm" className="flex-none" />
          <span className="min-w-0 break-words">{t('refs.missed')}</span>
        </div>
      </Presence>
      <DropArea tone="row" onFiles={(files) => void addFiles(files)} onLinks={addLinks} className="rounded-md">
        <div tabIndex={0} aria-label={t('refs.board')} className="flex min-w-0 flex-col gap-sp-2 rounded-md p-sp-2">
          <PresenceList className={`grid gap-sp-2 ${grid}`} items={shown.map((ref) => ({ key: ref.id, node: card(ref) }))} />
          <Presence show={shown.length === 0} kind="fade">
            <p className="flex items-center justify-center gap-sp-2 px-sp-4 py-sp-5 text-center text-13 text-ink-3">
              <Icon name="layers" size="sm" className="flex-none" />
              <span>{t('refs.empty')}</span>
            </p>
          </Presence>
        </div>
      </DropArea>
    </div>
  )
}
