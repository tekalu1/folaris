import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import type { ProjectSummary, WorkKind } from '../../types'
import { helpPath } from '../../lib/help'
import { ApiError, api, thumbUrl } from '../../lib/api'
import { clockLabel, whenLabel } from '../../lib/format'
import { AppFrame } from '../../ui/blocks/AppFrame'
import { ListHead } from '../../ui/blocks/ListHead'
import { useNarrow } from '../../ui/blocks/narrow'
import { WorkCard } from '../../ui/blocks/WorkCard'
import { Button } from '../../ui/parts/Button'
import { Icon, type IconName } from '../../ui/parts/Icon'
import { Presence } from '../../ui/parts/motion/Presence'
import { PresenceList } from '../../ui/parts/motion/PresenceList'
import { Spin } from '../../ui/parts/motion/Spin'
import { Notice } from '../../ui/parts/Notice'
import { Segmented } from '../../ui/parts/Segmented'

type Filter = 'all' | WorkKind

const NEW_VIDEO_SEC = 60

function progressOf(work: ProjectSummary): number | undefined {
  if (work.stageState !== 'running' || work.total <= 0) return undefined
  return Math.round((work.doneCount / work.total) * 100)
}

function Empty({ icon, text, children }: { icon: IconName; text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-sp-3 py-sp-7 text-center text-ink-3">
      <div className="relative grid size-empty place-items-center text-ink-2">
        <span aria-hidden="true" className="absolute inset-[19%] rounded-pill bg-raised" />
        <span className="relative grid place-items-center">
          <Icon name={icon} size="lg" />
        </span>
      </div>
      <p className="font-display text-28 leading-tight text-ink">{text}</p>
      {children}
    </div>
  )
}

export function ListScreen() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const ph = useNarrow()
  const [works, setWorks] = useState<ProjectSummary[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [deleteFailed, setDeleteFailed] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [createFailed, setCreateFailed] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setWorks(await api.listProjects())
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const titleOf = (work: ProjectSummary) => work.title.trim() || t('works.untitled')
  const q = query.trim().toLowerCase()
  const shown = (works ?? []).filter((work) => (filter === 'all' || work.kind === filter) && (!q || titleOf(work).toLowerCase().includes(q)))

  async function remove(id: string) {
    try {
      await api.deleteWorks([id])
      setDeleteFailed(false)
    } catch {
      setDeleteFailed(true)
    }
    await load()
  }
  async function create() {
    if (creating) return
    setCreating(true)
    setCreateFailed(null)
    try {
      const project = await api.createProject({ requestId: crypto.randomUUID(), targetSec: NEW_VIDEO_SEC })
      navigate(`/p/${project.id}/sources`)
    } catch (e) {
      setCreateFailed(e instanceof ApiError ? e.message : t('api.failed'))
      setCreating(false)
    }
  }
  function clear() {
    setQuery('')
    setSearching(false)
    setFilter('all')
  }

  const head = (
    <ListHead
      onCreate={() => void create()}
      creating={creating}
      search={{ open: searching, onOpenChange: setSearching, value: query, onChange: setQuery }}
    />
  )
  const item = (value: Filter, icon: IconName, text: string) => (ph ? { value, icon, tip: text } : { value, icon, text })
  const notes = [
    deleteFailed ? { key: 'failed', node: <Notice text={t('works.deleteFailed')} alert /> } : null,
    createFailed ? { key: 'create', node: <Notice text={t('works.createFailed', { reason: createFailed })} alert /> } : null,
  ].filter((note) => note !== null)

  return (
    <AppFrame head={head} scroll>
      <section aria-label={t('works.list')} className={ph ? 'px-sp-3 pb-sp-6' : 'px-sp-7 pb-sp-7'}>
        <div className={`flex flex-wrap items-end ${ph ? 'mt-sp-2 mb-sp-3 gap-x-sp-3 gap-y-sp-2 px-sp-1' : 'mt-sp-4 mb-sp-5 gap-sp-4 px-sp-2'}`}>
          <h2 className={`flex items-baseline gap-sp-3 font-display leading-tight tracking-display text-ink ${ph ? 'text-40' : 'text-56'}`}>
            {t('works.title')}
            {works ? <span className="font-body text-16 tracking-normal text-ink-3 tabular-nums">{shown.length}</span> : null}
          </h2>
          <div className="mb-sp-1 ml-auto">
            <Segmented
              label={t('works.filter')}
              items={[item('all', 'grid', t('works.all')), item('studio', 'studio', t('works.kind.studio')), item('short', 'short', t('works.kind.short'))]}
              value={filter}
              onChange={setFilter}
            />
          </div>
        </div>

        <PresenceList className={`flex flex-col gap-sp-2 ${ph ? 'px-sp-1' : 'px-sp-2'} ${notes.length === 0 ? '' : ph ? 'mb-sp-3' : 'mb-sp-5'}`} items={notes} />

        {works === null && !loadFailed ? (
          <div className="grid place-items-center py-sp-8 text-ink-3">
            <Spin>
              <Icon name="spinner" size="lg" />
            </Spin>
          </div>
        ) : null}

        {loadFailed && works === null ? (
          <div role="alert" className="flex flex-col items-center gap-sp-3 py-sp-7 text-ink-3">
            <p className="text-14">{t('works.loadFailed')}</p>
            <Button icon="refresh" tone="ghost" onClick={() => void load()}>
              {t('works.retry')}
            </Button>
          </div>
        ) : null}

        <PresenceList
          className={`grid items-start ${ph ? 'grid-cols-2 gap-x-sp-1 gap-y-sp-2' : 'grid-cols-3 gap-x-sp-3 gap-y-sp-4 lg:grid-cols-4'}`}
          items={shown.map((work) => ({
            key: work.id,
            node: (
              <WorkCard
                to={`/p/${work.id}`}
                title={titleOf(work)}
                kind={work.kind}
                format={work.format}
                when={whenLabel(work.updatedAt, i18n.language, t('works.now'))}
                src={work.thumb ? thumbUrl(work.id, work.thumb, ph ? 180 : 300) : undefined}
                duration={work.durationSec ? clockLabel(work.durationSec) : undefined}
                progress={progressOf(work)}
                onDelete={() => remove(work.id)}
                compact={ph}
              />
            ),
          }))}
        />

        <Presence show={works !== null && works.length > 0 && shown.length === 0} kind="move">
          <Empty icon="search" text={t('works.empty')}>
            <Button icon="close" tone="ghost" onClick={clear}>
              {t('works.clear')}
            </Button>
          </Empty>
        </Presence>
        <Presence show={works !== null && works.length === 0} kind="move">
          <Empty icon="plus" text={t('works.none')}>
            <Button icon="question" tone="ghost" onClick={() => navigate(helpPath('list'))}>
              {t('storage.first')}
            </Button>
          </Empty>
        </Presence>
      </section>
    </AppFrame>
  )
}
