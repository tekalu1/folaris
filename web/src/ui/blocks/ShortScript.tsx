import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fileUrl, thumbUrl } from '../../lib/api'
import { headOf } from '../../lib/marks'
import type { Pencil, PencilMarks } from '../../lib/pencil'
import { shortRows } from '../../lib/script-rows'
import { clock, type EditorTrack } from '../../lib/tracks'
import { Button } from '../parts/Button'
import { Icon } from '../parts/Icon'
import { Menu } from '../parts/Menu'
import { LockedRow, SceneRow, TrackRow } from '../parts/ScriptRow'
import { MarkNo, Markable } from './Markable'
import { sceneItems, type SceneOps, type TimelineScene } from './StudioTimeline'

const THUMB_W = 104

interface ShortScriptProps extends SceneOps {
  tracks: EditorTrack[]
  total: number
  selected?: string
  onPick: (clip?: string) => void
  projectId: string
  scenes: readonly TimelineScene[]
  fps: number
  current: number
  compact: boolean
  onSeek: (index: number) => void
  pen: PencilMarks
  onPencil: (p: Pencil) => void
}

export function ShortScript({ tracks, total, selected, onPick, projectId, scenes, fps, current, compact, onSeek, pen, onPencil, ...sceneOps }: ShortScriptProps) {
  const { t } = useTranslation()
  const rows = shortRows(tracks, scenes, fps)
  const list = useRef<HTMLOListElement>(null)
  const menuAnchor = useRef<HTMLElement | null>(null)
  const [menuFor, setMenuFor] = useState<number | null>(null)
  const menuId = useId()
  const menuItems = menuFor !== null && menuFor < scenes.length ? sceneItems(t, menuFor, scenes.length, sceneOps, () => onPencil({ type: 'scene', index: menuFor, tab: 'pic' }), true) : []

  useEffect(() => {
    const box = list.current
    const row = box?.children[current]
    if (!box || !(row instanceof HTMLElement)) return
    const top = row.offsetTop
    const bottom = top + row.offsetHeight
    if (top < box.scrollTop) box.scrollTop = top
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight
  }, [current])

  if (scenes.length === 0) return <p className="p-sp-4 text-13 text-ink-3">{t('studio.empty')}</p>
  return (
    <>
    <ol
      ref={list}
      aria-label={t('studio.scriptRows')}
      className={`relative flex min-h-0 flex-1 flex-col overflow-y-auto ${compact ? 'gap-sp-1' : 'gap-sp-2 px-sp-3'}`}
    >
      {scenes.map((scene, i) => {
        const n = i + 1
        const said = scene.narration || scene.caption
        const from = clock(scene.from / fps)
        return (
          <li key={scene.id} className="flex flex-col gap-sp-1">
            <Markable as="div" target={{ kind: 'scene', beatId: scene.id, scene: n }} label={t('mark.scene', { n, text: headOf(said) || t('mark.empty') })} className="rounded-sm">
              <SceneRow
                picture={scene.file && !scene.video ? thumbUrl(projectId, scene.file, THUMB_W) : undefined}
                videoSrc={scene.file && scene.video ? fileUrl(projectId, scene.file) : undefined}
                video={scene.video}
                busy={scene.busy}
                name={t('studio.scene', { n })}
                time={compact ? from : `${from}–${clock(scene.to / fps)}`}
                badge={<MarkNo />}
                text={scene.narration}
                caption={scene.caption}
                current={i === current}
                editing={pen.scene === i}
                compact={compact}
                onSelect={() => {
                  onPick(tracks.find(row => row.main && row.kind === 'video')?.clips.find(c => c.scene === scene.id && c.role === 'visual')?.id)
                  onSeek(i)
                }}
                tool={
                  <span className={compact ? 'flex' : 'flex flex-col gap-sp-0'}>
                    <Button icon="pencil" size="sm" tone="ghost" label={t('studio.editScene', { n })} onClick={() => onPencil({ type: 'scene', index: i, tab: 'pic' })} />
                    <Button
                      icon="more"
                      size="sm"
                      tone="ghost"
                      label={t('studio.sceneMenu', { n })}
                      popup="menu"
                      expanded={menuFor === i}
                      controls={menuFor === i ? menuId : undefined}
                      onClick={(e) => {
                        menuAnchor.current = e.currentTarget
                        setMenuFor((open) => (open === i ? null : i))
                      }}
                    />
                  </span>
                }
              />
            </Markable>
            {rows[i].map(({ track, clip }) => {
              const kind = clip.appearance === 'caption' ? t('studio.track.caption')
                : track.soundKind === 'bgm' ? t('studio.track.bgm') : t(`studio.kind.${track.kind}`)
              const content = clip.text || clip.title || clip.object?.prompt || clip.file || t('studio.trackEmpty')
              const active = selected === clip.id
              return (
                <LockedRow
                  key={clip.id}
                  name={[kind, track.name !== kind && track.name].filter(Boolean).join(' · ')}
                  content={content}
                  time={`${clock(clip.fromSec)}–${clock(clip.toSec ?? total / fps)}`}
                  badge={t('studio.studioBadge')}
                  hint={t('studio.lockedHint')}
                  compact={compact}
                  active={active}
                  onSelect={() => onPick(clip.id)}
                />
              )
            })}
          </li>
        )
      })}
    </ol>
    <Menu
      open={menuItems.length > 0}
      onClose={() => setMenuFor(null)}
      anchor={menuAnchor}
      label={menuFor !== null ? t('studio.sceneMenu', { n: menuFor + 1 }) : ''}
      items={menuItems}
      align="end"
      id={menuId}
    />
    </>
  )
}

export interface ShortSong {
  id: string
  from: number
  to: number
  title: string
  volume: number
}

interface ShortTracksProps {
  songs: readonly ShortSong[]
  voice: { name: string; speed: number }
  remake: { done: number; total: number } | null
  pen: PencilMarks
  onPencil: (p: Pencil) => void
}

export function ShortTracks({ songs, voice, remake, pen, onPencil }: ShortTracksProps) {
  const { t } = useTranslation()
  const kind = t('studio.track.bgm')
  return (
    <div className="flex flex-none flex-col gap-sp-1">
      <TrackRow
        icon="mic"
        kind={t('studio.track.voice')}
        name={voice.name}
        meta={remake ? t('pencil.remaking', { k: remake.done, n: remake.total }) : t('pencil.speedValue', { n: voice.speed })}
        label={t('pencil.voRow')}
        editing={pen.vo}
        busy={remake !== null}
        onEdit={() => onPencil({ type: 'vo' })}
      />
      {songs.length === 0 ? (
        <TrackRow icon="music" kind={kind} name={t('studio.noSong')} action="plus" label={t('studio.addSong')} editing={pen.bgm} onEdit={() => onPencil({ type: 'bgm' })} />
      ) : null}
      {songs.map((song) => (
        <TrackRow
          key={song.id}
          icon="music"
          kind={kind}
          name={song.title}
          meta={[songs.length > 1 ? t('studio.songRange', { from: song.from + 1, to: song.to + 1 }) : '', `${song.volume}%`].filter(Boolean).join(' · ')}
          label={t('studio.editSong', { name: song.title })}
          editing={pen.bgm && pen.band === song.id}
          onEdit={() => onPencil({ type: 'bgm', band: song.id })}
        />
      ))}
    </div>
  )
}

export function ShortScriptHead({ count, seconds }: { count: number; seconds: number }) {
  const { t } = useTranslation()
  return (
    <div className="flex h-head flex-none items-center gap-sp-2 px-sp-4 text-13 font-med text-ink-2">
      <Icon name="script" size="sm" className="flex-none" />
      <span>{t('planDocs.tab.script')}</span>
      <span className="text-12 font-reg text-ink-3 tabular-nums">{t('studio.scenes', { n: count, time: clock(seconds) })}</span>
    </div>
  )
}
