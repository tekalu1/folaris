import type { AssetsBody } from '@shared/types'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Composition, Platform } from 'xinema'
import { Preview as XinemaPreview } from 'xinema/react'
import type { PreviewHandle } from 'xinema/react'
import { createBrowserModelPlatform } from 'xinema/three'
import type { Beat } from '../types'
import type { Format, VideoProps } from '@shared/types'
import { savedTimeline, tracksOf } from '@shared/tracks'
import { MODEL_LIMITS } from '@shared/objects'
import { FONT_URL, fileBase } from '../lib/api'
import { withDraft, type ObjectDraft } from '../lib/object-drag'
import { createMainComposition } from '@video/Main'
import { objectBox } from '@video/objects'
import { xinemaPreviewPlayer, type ObjectTools, type PreviewPlayer } from './player'
import { useAudioContext } from './useAudioContext'
import { Icon } from '../ui/parts/Icon'
import { previewThumbWidth, withThumbWidth } from './preview-thumb'

/** A scene drawn from a cited page (`video/stage.ts`): its file must stay the page's file. */
const staging = (beat: Beat) => !!(beat.asset.page || beat.asset.count || beat.asset.versus || beat.asset.hook)

export function XinemaPlayerView(props: {
  projectId: string
  beats: Beat[]
  assets?: AssetsBody
  format?: Format
  voiceGainDb?: number
  frames: number
  setPlayer: (p: PreviewPlayer | null) => void
}) {
  const audioCtx = useAudioContext()
  if (!audioCtx) return null
  return <XinemaPlayerBody {...props} audioCtx={audioCtx} />
}

function XinemaPlayerBody({
  projectId,
  beats,
  assets,
  format,
  voiceGainDb,
  frames,
  setPlayer,
  audioCtx,
}: {
  projectId: string
  beats: Beat[]
  assets?: AssetsBody
  format?: Format
  voiceGainDb?: number
  frames: number
  setPlayer: (p: PreviewPlayer | null) => void
  audioCtx: AudioContext
}) {
  const { t } = useTranslation()
  const ref = useRef<PreviewHandle<VideoProps> | null>(null)
  const failures = useRef(new Map<string, { name: string; message: string }>())
  const [problem, setProblem] = useState<{ name: string; message: string } | null>(null)
  const noteFailure = (src: string, error?: unknown) => {
    if (error === undefined) failures.current.delete(src)
    else failures.current.set(src, error instanceof Error ? { name: error.name, message: error.message } : { name: 'Error', message: String(error) })
    setProblem(failures.current.size > 0 ? [...failures.current.values()][0] ?? null : null)
  }
  const draft = useRef<ObjectDraft | null>(null)
  const orders = useRef(new WeakMap<VideoProps, number>())
  const lastOrder = useRef(0)
  const [platform, setPlatform] = useState<Platform | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const thumbCap = useRef(0)
  const [thumbWidth, setThumbWidth] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      const width = previewThumbWidth(el.clientWidth, window.devicePixelRatio, thumbCap.current)
      if (width !== undefined) setThumbWidth((current) => (width > current ? width : current))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const created = createBrowserModelPlatform({
      dracoDecoderPath: '/three/draco/',
      ktx2TranscoderPath: '/three/basis/',
      memoryLimitBytes: MODEL_LIMITS.browserMemoryBytes,
    })
    const platform: Platform = {
      ...created,
      loadModel: (src) => {
        const loading = created.loadModel!(src)
        return loading.then(
          (source) => ({
            ...source,
            dispose: () => source.dispose(),
            render: (seconds, target, options) => {
              try {
                return source.render(seconds, target, options).then(
                  (drawn) => {
                    noteFailure(src)
                    return drawn
                  },
                  (error) => {
                    noteFailure(src, error)
                    throw error
                  },
                )
              } catch (error) {
                noteFailure(src, error)
                throw error
              }
            },
          }),
          (error) => {
            noteFailure(src, error)
            throw error
          },
        )
      },
    }
    failures.current.clear()
    setProblem(null)
    setPlatform(platform)
    return () => {
      setPlatform(null)
      void created.close?.()
    }
  }, [])
  const comp = useMemo<Composition<VideoProps>>(() => {
    const main = createMainComposition(FONT_URL(), format)
    return { ...main, render: (p) => main.render(withDraft(p, orders.current.get(p), draft.current)) }
  }, [format])
  thumbCap.current = comp.width
  const previewBeats = useMemo(
    () =>
      beats.map((beat) =>
        thumbWidth > 0 && beat.asset?.status === 'ready' && beat.asset.file && beat.asset.mediaType !== 'video' && !staging(beat)
          ? { ...beat, asset: { ...beat.asset, file: withThumbWidth(beat.asset.file, thumbWidth) } }
          : beat,
      ),
    [beats, thumbWidth],
  )
  const previewProps = useMemo<VideoProps>(
    () => ({ beats: previewBeats, fileBase: fileBase(projectId), fontUrl: FONT_URL(), timeline: savedTimeline(assets, beats), music: assets?.music, tracks: tracksOf(assets), ...(format ? { format } : {}), ...(voiceGainDb ? { voiceGainDb } : {}) }),
    [previewBeats, beats, projectId, assets, format, voiceGainDb],
  )
  if (!orders.current.has(previewProps)) orders.current.set(previewProps, ++lastOrder.current)
  const initialFrame = useRef<number | null>(null)
  if (initialFrame.current === null) initialFrame.current = Math.min(10, Math.max(0, frames - 1))

  useEffect(() => {
    const handle = ref.current
    if (!handle) return
    handle.seek(initialFrame.current ?? 0)
    const objects: ObjectTools = {
      draft(trackId, clipId, place, object) {
        draft.current = place || object ? { trackId, clipId, place, ...(object ? { object } : {}), upTo: lastOrder.current } : null
        if (!handle.playing) handle.seek(handle.frame)
      },
      box: objectBox,
    }
    setPlayer(xinemaPreviewPlayer(handle, audioCtx, objects))
    return () => setPlayer(null)
  }, [setPlayer, audioCtx, format, platform])

  return (
    <div ref={box} className="relative h-full w-full">

      {platform && thumbWidth > 0 ? <XinemaPreview key={format ?? 'default'} ref={ref} comp={comp} props={previewProps} audio={audioCtx} platform={platform} style={{ width: '100%', height: '100%', display: 'block' }} /> : null}
      {problem ? (
        <div role="alert" className="pointer-events-none absolute inset-x-sp-2 top-sp-2 z-20 flex max-h-28 flex-col gap-sp-1 overflow-auto rounded-md bg-raised-2 p-sp-2 text-11 leading-snug text-ink shadow-pop">
          <span className="flex items-center gap-sp-1 font-med">
            <Icon name="info" size="sm" />
            {problem.name === 'ModelMemoryError' ? t('studio.modelPreviewTooHeavy') : t('studio.modelPreviewLoadFailed')}
          </span>
          <span className="min-w-0 break-words text-ink-3">{problem.message}</span>
        </div>
      ) : null}
    </div>
  )
}
