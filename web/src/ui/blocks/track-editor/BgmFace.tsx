import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Band } from '@shared/bands'
import type { BriefMusic, MusicTrack } from '@shared/types'
import { trackItem, trackSeconds, type SourceItem, type Sources } from '../../../lib/sources'
import { addedLabel, songRows } from '../../../lib/tracks'
import { Icon } from '../../parts/Icon'
import { TINT } from '../../parts/motion/tint'
import { Range } from '../../parts/Range'
import { Switch } from '../../parts/Switch'
import { SourcePicker } from '../SourcePicker'
import { BAND_SWITCHES, LAB, META, type SceneDraft } from './common'

const MOODS = ['bright', 'calm', 'comic', 'cool', 'moving'] as const

// i18n-dynamic: source.mood.

export function BgmFace({
  short,
  projectId,
  sources,
  band,
  bands,
  music,
  briefMusic,
  draft,
  put,
  setDraft,
  onRemove,
}: {
  short: boolean
  projectId: string
  sources: Sources
  band: Band | undefined
  bands: readonly Band[]
  music: Readonly<Record<string, MusicTrack>>
  briefMusic?: BriefMusic
  draft: SceneDraft
  put: (patch: Partial<SceneDraft>) => void
  setDraft: (update: (d: SceneDraft) => SceneDraft) => void
  onRemove: (trackId: string) => void
}) {
  const { t, i18n } = useTranslation()
  const shown = draft.song ?? null
  const value = shown?.key ?? (band ? `make:${band.trackId}` : null)
  const switchLabel = { fadeIn: t('pencil.fadeIn'), fadeOut: t('pencil.fadeOut'), duck: t('pencil.duck') }

  const [fresh, setFresh] = useState<Record<string, MusicTrack>>({})
  const tracks = useMemo(() => ({ ...music, ...fresh }), [music, fresh])
  const used = useMemo(() => new Set(bands.map((b) => b.trackId)), [bands])
  const rows = useMemo(() => songRows(tracks, used), [tracks, used])

  const [seconds, setSeconds] = useState<Record<string, number | undefined>>({})
  useEffect(() => {
    let live = true
    for (const track of rows)
      void trackSeconds(projectId, track).then((sec) => {
        if (live && sec !== undefined) setSeconds((s) => (s[track.id] === sec ? s : { ...s, [track.id]: sec }))
      })
    return () => {
      live = false
    }
  }, [projectId, rows])

  const items = useMemo(() => rows.map((track) => trackItem(projectId, track, seconds[track.id])), [projectId, rows, seconds])
  const when = (item: SourceItem) => (item.ref.type === 'track' ? addedLabel(item.addedAt, i18n.language) : '')
  const locked = (item: SourceItem) => item.ref.type === 'track' && (used.has(item.ref.track.id) || draft.song?.key === item.key)
  const remove = (item: SourceItem) => {
    if (item.ref.type !== 'track') return
    const id = item.ref.track.id
    setFresh((f) => {
      const next = { ...f }
      delete next[id]
      return next
    })
    onRemove(id)
  }

  return (
    <div className="flex flex-col gap-sp-2">
      <SourcePicker
        kind="audio"
        sources={sources}
        value={value}
        onPick={(item) => put({ song: item, bgmOn: true })}
        defaultMode={items.length > 0 ? 'make' : 'find'}
        made={items}
        onMade={(item) => {
          if (item.ref.type !== 'track') return
          const track = item.ref.track
          setFresh((f) => ({ ...f, [track.id]: track }))
          if (item.durationSec !== undefined) setSeconds((s) => ({ ...s, [track.id]: item.durationSec }))
        }}
        rowMeta={when}
        removal={(item) => (!short && item.ref.type === 'track' ? { locked: locked(item), onRemove: () => remove(item) } : undefined)}
        subjects={MOODS.map((k) => t(`source.mood.${k}`))}
        defaultPrompt={briefMusic?.mood ?? ''}
        defaultSong={{ tempo: briefMusic?.tempo, words: briefMusic?.words }}
      />
      <div className={LAB}>{t('pencil.volume')}</div>
      <div className="flex items-center gap-sp-2">
        {!short && <Switch on={draft.bgmOn} label={t('pencil.bgmOn')} onChange={(on) => put({ bgmOn: on })} disabled={!draft.bgmOn && !draft.song && !band} />}
        <div className={`flex min-w-0 flex-1 items-center gap-sp-2 text-ink-3 ${TINT} ${draft.bgmOn ? '' : 'pointer-events-none opacity-40'}`}>
          <Icon name="volume" size="sm" className="flex-none" />
          <Range label={t('pencil.bgmVolume')} value={draft.volume} disabled={!draft.bgmOn} onChange={(v) => put({ volume: v })} valueText={`${draft.volume}%`} className="min-w-0 flex-1" />
          <span className={`${META} text-ink-3`}>{draft.volume}%</span>
        </div>
      </div>
      {!short && <div className={`flex flex-col ${TINT} ${draft.bgmOn ? '' : 'pointer-events-none opacity-40'}`}>
        {BAND_SWITCHES.map((k) => (
          <div key={k} className="flex min-h-btn-lg items-center justify-between gap-sp-2">
            <span className="min-w-0 text-13 break-words text-ink-2">{switchLabel[k]}</span>
            <Switch on={draft[k]} label={switchLabel[k]} disabled={!draft.bgmOn} onChange={(on) => setDraft((d) => ({ ...d, [k]: on }))} />
          </div>
        ))}
      </div>}
    </div>
  )
}
