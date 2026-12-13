import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { extensionOf, formatBytes, type Attachment } from '@shared/attachments'
import { MODEL_LIMITS, OBJECT_CANDIDATES, OBJECT_PROMPT_MAX, withModelLook, type ModelLook } from '@shared/objects'
import { type ClipObject, type ModelArt, type ObjectCandidate, type ObjectKind, type ObjectWay } from '@shared/types'
import { api, thumbUrl } from '../../../lib/api'
import { projectSources, SourceRefusal, UPLOAD_RULES } from '../../../lib/sources'
import { artPicture } from '../../../video/object-art'
import { Button } from '../../parts/Button'
import { DropArea } from '../../parts/DropArea'
import { FilePicker } from '../../parts/FilePicker'
import { Icon } from '../../parts/Icon'
import { Menu } from '../../parts/Menu'
import { Fill } from '../../parts/motion/Fill'
import { Presence } from '../../parts/motion/Presence'
import { Pressable } from '../../parts/motion/Pressable'
import { Range } from '../../parts/Range'
import { Spin } from '../../parts/motion/Spin'
import { TINT } from '../../parts/motion/tint'
import { Segmented } from '../../parts/Segmented'
import { Switch } from '../../parts/Switch'
import { SourceTile } from '../../parts/SourceItem'
import { TextArea, TextField } from '../../parts/TextField'

// i18n-dynamic: studio.objectWay.
// i18n-dynamic: studio.modelBuiltin.

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--sz-obj-tile)),1fr))] gap-sp-2'
const NOTE = 'flex min-h-btn items-center gap-sp-2 text-12 text-ink-3'
type ObjectMode = 'make' | 'up'

function UploadRow({ projectId, kind, item, checked, onPick }: { projectId: string; kind: ObjectKind; item: Attachment; checked: boolean; onPick: () => void }) {
  const { t } = useTranslation()
  const [broken, setBroken] = useState(false)
  const ext = extensionOf(item.name)
  const picture = kind === 'object2d' && !broken ? thumbUrl(projectId, `attachments/${item.id}`, 44) : undefined
  const meta = `${ext.toUpperCase()}${ext === 'png' ? ` · ${t('studio.objectTransparent')}` : ''} · ${formatBytes(item.bytes)}`
  return (
    <Pressable
      type="button"
      role="radio"
      aria-checked={checked}
      paint="class"
      squeeze="none"
      onClick={onPick}
      className={`flex min-h-btn w-full min-w-0 items-center gap-sp-2 rounded-md p-sp-1 text-left ${TINT} ${checked ? 'bg-sel' : 'hover:bg-hover'}`}
    >
      <span className={`grid size-btn-lg flex-none place-items-center overflow-hidden rounded-sm text-ink-3 ${ext === 'png' ? 'obj-checker' : 'bg-well'}`}>
        {picture ? <img src={picture} alt="" draggable={false} onError={() => setBroken(true)} className="block size-full object-contain" /> : <Icon name={kind === 'object2d' ? 'flat' : 'cube'} size="sm" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col py-sp-0">
        <span className="min-w-0 overflow-hidden text-13 leading-snug text-ink text-ellipsis whitespace-nowrap">{item.name}</span>
        <span className="text-11 leading-snug text-ink-3 tabular-nums">{meta}</span>
      </span>
      <span className={`flex flex-none text-accent ${TINT} ${checked ? 'opacity-100' : 'opacity-0'}`}>
        <Icon name="check" size="xs" />
      </span>
    </Pressable>
  )
}

function NumberRow({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  unit: string
  onChange: (value: number) => void
}) {
  const [text, setText] = useState<string | null>(null)
  const shown = Math.round(value * 10) / 10
  const commit = () => {
    const raw = (text ?? '').trim()
    const n = Number(raw)
    setText(null)
    if (raw !== '' && Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)))
  }
  return (
    <div className="flex items-center gap-sp-2">
      <span className="w-[5em] flex-none text-12 text-ink-3">{label}</span>
      <Range label={label} value={value} min={min} max={max} step={step} valueText={`${shown}${unit}`} onChange={onChange} />
      <TextField
        label={label}
        inputMode="decimal"
        suffix={unit}
        className="w-[7em] flex-none"
        value={text ?? String(shown)}
        onChange={setText}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setText(null)
        }}
      />
    </div>
  )
}
export function ObjectFace({
  projectId,
  kind,
  object,
  pickedId,
  onPick,
  onPreview,
  look,
  onLook,
  shownBytes,
}: {
  projectId: string
  kind: ObjectKind
  object: ClipObject
  pickedId: string | null
  onPick: (id: string | null) => void
  onPreview?: (object: ClipObject | null) => void
  look: ModelLook
  onLook: (look: ModelLook) => void
  shownBytes?: number
}) {
  const { t } = useTranslation()
  const sources = useMemo(() => projectSources(projectId), [projectId])
  const [mode, setMode] = useState<ObjectMode>('make')
  const [prompt, setPrompt] = useState(object.prompt ?? '')
  const [way, setWay] = useState<ObjectWay>('llm')
  const [menu, setMenu] = useState(false)
  const [making, setMaking] = useState(false)
  const [made, setMade] = useState<ObjectCandidate[]>([])
  const [uploads, setUploads] = useState<Attachment[]>([])
  const [ways, setWays] = useState<{ way: ObjectWay; kinds: ObjectKind[]; available: boolean }[]>([{ way: 'llm', kinds: ['object2d', 'object3d'], available: true }])
  const [sending, setSending] = useState<{ name: string; share: number } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const anchor = useRef<HTMLButtonElement | null>(null)
  const clipAnchor = useRef<HTMLButtonElement | null>(null)
  const [clipMenu, setClipMenu] = useState(false)
  const [thumbBroken, setThumbBroken] = useState(false)
  const alive = useRef(true)
  const previewRef = useRef(onPreview)
  previewRef.current = onPreview
  useEffect(() => () => previewRef.current?.(null), [])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const model = 'model' in object ? object.model : null
  const shownModel = model ? withModelLook(model, look) : null
  const clips = model?.clips ?? []
  const camera = shownModel?.camera ?? {}
  const setLook = (patch: ModelLook) => onLook({ ...look, ...patch })
  const setCamera = (patch: NonNullable<ModelArt['camera']>) => setLook({ camera: { ...(look.camera ?? {}), ...patch } })

  const wanted = (a: Attachment) => UPLOAD_RULES[kind].ext.includes(extensionOf(a.name))
  useEffect(() => {
    let live = true
    api.objectOptions(projectId).then(
      (options) => {
        if (!live) return
        setWays(options.ways)
        const usable = options.ways.filter((w) => w.available && w.kinds.includes(kind))
        const preferred = options.defaults[kind]
        if (usable.some((w) => w.way === preferred)) setWay(preferred)
        else if (usable[0]) setWay(usable[0].way)
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [projectId, kind])

  useEffect(() => {
    let live = true
    api.listAttachments(projectId).then(
      (items) => {
        if (live) setUploads(items.filter(wanted))
      },
      () => undefined,
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, kind])

  const fail = (err: unknown) => {
    if (err instanceof SourceRefusal) setProblem(t(`source.refuse.${err.reason}`, { mb: UPLOAD_RULES[kind].maxMb }))
    else setProblem(err instanceof Error && err.message ? err.message : t('source.failed'))
  }

  const preview = (c: ObjectCandidate | null) => {
    if (!c) return onPreview?.(null)
    const text = prompt.trim() || object.prompt
    onPreview?.({ ...c.art, ...(text ? { prompt: text } : {}), ...(c.source ? { source: c.source } : {}) })
  }

  const make = async () => {
    const text = prompt.trim()
    if (!text || making) return
    setMaking(true)
    setProblem(null)
    onPick(null)
    preview(null)
    try {
      let { generation } = await api.generateObjects(projectId, { kind, prompt: text, way })
      while (generation.status === 'running' && alive.current) {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        if (!alive.current) return
        generation = (await api.objectGeneration(projectId, generation.id)).generation
      }
      if (!alive.current) return
      if (generation.status === 'failed') throw new Error(generation.error?.message ?? t('source.failed'))
      setMade(generation.candidates)
    } catch (e) {
      if (alive.current) setProblem(e instanceof Error ? e.message : String(e))
    } finally {
      if (alive.current) setMaking(false)
    }
  }

  const upload = async (file: File) => {
    if (sending) return
    setProblem(null)
    setSending({ name: file.name, share: 0 })
    try {
      const item = await sources.upload(kind, file, (share) => setSending((s) => (s ? { ...s, share } : s)))
      if (item.ref.type !== 'attachment') return
      const attachment: Attachment = { ...item.ref.attachment, type: file.type, at: new Date().toISOString() }
      setUploads((list) => [attachment, ...list.filter((x) => x.id !== attachment.id)])
      onPick(`up:${attachment.id}`)
      preview(null)
    } catch (err) {
      fail(err)
    } finally {
      setSending(null)
    }
  }

  const makePane = (
    <>
      <TextArea label={t('studio.objectPrompt')} placeholder={t('studio.objectPromptHint')} rows={3} value={prompt} onChange={(v) => setPrompt(v.slice(0, OBJECT_PROMPT_MAX))} />
      <div className="flex items-center gap-sp-2">
        <Button ref={anchor} icon="auto" size="sm" popup="menu" expanded={menu} onClick={() => setMenu((v) => !v)}>
          {t(`studio.objectWay.${way}`)}
        </Button>
        <Menu
          open={menu}
          onClose={() => setMenu(false)}
          anchor={anchor}
          label={t('studio.objectWays')}
          items={ways.filter((w) => w.available && w.kinds.includes(kind)).map((w) => ({
            key: w.way,
            icon: 'auto',
            label: t(`studio.objectWay.${w.way}`),
            onSelect: () => setWay(w.way),
          }))}
        />
        <span className="flex-1" />
        <Button icon="wand" tone="primary" size="sm" disabled={making || !prompt.trim()} onClick={() => void make()}>
          {made.length > 0 ? t('source.makeAgain') : t('source.make')}
        </Button>
      </div>
      {making ? (
        <div className={GRID} aria-busy="true" aria-label={t('source.making')}>
          {Array.from({ length: OBJECT_CANDIDATES }, (_, i) => (
            <div key={i} className="grid aspect-square place-items-center rounded-sm bg-well text-ink-3">
              <Spin>
                <Icon name="spinner" size="sm" />
              </Spin>
            </div>
          ))}
        </div>
      ) : (
        <Presence show={made.length > 0} kind="move" className={GRID}>
          {made.map((c, i) => (
            <SourceTile
              key={c.id}
              frame="square"
              name={t('studio.objectCandidate', { n: i + 1 })}
              picture={'raster' in c.art ? thumbUrl(projectId, c.art.raster.file, 44) : artPicture(c.art)}
              made
              checked={c.id === pickedId}
              onPick={() => {
                const next = c.id === pickedId ? null : c.id
                onPick(next)
                preview(next ? c : null)
              }}
            />
          ))}
        </Presence>
      )}
    </>
  )

  const upPane = (
    <>
      <DropArea tone="pick" disabled={Boolean(sending)} onFiles={(files) => files[0] && void upload(files[0])} className="flex flex-col gap-sp-2 rounded-md p-sp-2">
        <div className="flex flex-wrap items-center gap-sp-2">
          <FilePicker label={t('source.choose')} icon="upload" accept={UPLOAD_RULES[kind].accept} multiple={false} disabled={Boolean(sending)} onPick={(files) => files[0] && void upload(files[0])}>
            {t('source.choose')}
          </FilePicker>
          <span className="text-11 text-ink-3">{t('studio.objectUploadTypes', { types: UPLOAD_RULES[kind].ext.map((x) => x.toUpperCase()).join('・'), mb: UPLOAD_RULES[kind].maxMb })}</span>
        </div>
        {sending ? (
          <div className="flex items-center gap-sp-2 rounded-md bg-panel p-sp-1">
            <span className="grid size-btn-lg flex-none place-items-center rounded-sm bg-well text-ink-3">
              <Spin>
                <Icon name="spinner" size="sm" />
              </Spin>
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-sp-0">
              <span className="min-w-0 overflow-hidden text-13 leading-snug text-ellipsis whitespace-nowrap">{sending.name}</span>
              <span className="text-11 leading-snug text-ink-3 tabular-nums">{t('source.sending', { name: `${Math.round(sending.share * 100)}%` })}</span>
              <Fill share={sending.share} label={t('source.sending', { name: sending.name })} />
            </span>
          </div>
        ) : null}
        <div role="radiogroup" aria-label={t('studio.objectUploaded')} className="flex flex-col">
          {uploads.map((item) => (
            <UploadRow key={item.id} projectId={projectId} kind={kind} item={item} checked={pickedId === `up:${item.id}`} onPick={() => { onPick(pickedId === `up:${item.id}` ? null : `up:${item.id}`); preview(null) }} />
          ))}
        </div>
      </DropArea>
    </>
  )

  const lookPane =
    kind === 'object3d' && model ? (
      <section aria-label={t('studio.modelLook')} className="flex min-w-0 flex-col gap-sp-2 pt-sp-2">
        <div className="flex min-h-btn items-center gap-sp-2 rounded-md bg-panel p-sp-1">
          <span className="grid size-btn-lg flex-none place-items-center overflow-hidden rounded-sm bg-well text-ink-3">
            {model.thumb && !thumbBroken ? (
              <img src={thumbUrl(projectId, model.thumb, 44)} alt="" draggable={false} onError={() => setThumbBroken(true)} className="block size-full object-contain" />
            ) : (
              <Icon name="cube" size="sm" />
            )}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="min-w-0 overflow-hidden text-13 leading-snug text-ellipsis whitespace-nowrap text-ink">
              {model.src.startsWith('builtin:') ? t(`studio.modelBuiltin.${model.src.slice(8)}`) : model.src.startsWith('data:') ? t('studio.modelMade') : model.src.slice(model.src.lastIndexOf('/') + 1)}
            </span>
            <span className="text-11 leading-snug text-ink-3 tabular-nums">
              {model.weight ? t('studio.modelWeight', { size: formatBytes(model.weight.estimatedBytes), faces: model.weight.triangles.toLocaleString() }) : t('studio.modelNotMeasured')}
            </span>
          </span>
        </div>
        {clips.length > 0 ? (
          <div className="flex items-center gap-sp-2">
            <Button ref={clipAnchor} icon="play" size="sm" popup="menu" expanded={clipMenu} onClick={() => setClipMenu((v) => !v)}>
              {shownModel?.clip ?? t('studio.modelMotionFirst')}
            </Button>
            <Menu
              open={clipMenu}
              onClose={() => setClipMenu(false)}
              anchor={clipAnchor}
              label={t('studio.modelMotion')}
              items={[
                { key: 'first', icon: 'undo', label: t('studio.modelMotionFirst'), onSelect: () => setLook({ clip: null }) },
                ...clips.map((name) => ({ key: name, icon: 'play' as const, label: name, onSelect: () => setLook({ clip: name }) })),
              ]}
            />
            <span className="flex-1" />
            <span className="text-12 text-ink-3">{t('studio.modelLoopShort')}</span>
            <Switch on={Boolean(shownModel?.loop)} label={t('studio.modelLoop')} onChange={(on) => setLook({ loop: on })} />
          </div>
        ) : null}
        <div className="flex items-center gap-sp-2">
          <span className="text-12 text-ink-3">{t('studio.modelCamera')}</span>
          <span className="flex-1" />
          <Button icon="undo" size="sm" tone="ghost" onClick={() => setLook({ camera: null })}>
            {t('studio.modelReset')}
          </Button>
        </div>
        <NumberRow label={t('studio.modelYaw')} value={camera.yaw ?? 0} min={-360} max={360} step={1} unit="°" onChange={(v) => setCamera({ yaw: v })} />
        <NumberRow label={t('studio.modelPitch')} value={camera.pitch ?? 0} min={-90} max={90} step={1} unit="°" onChange={(v) => setCamera({ pitch: v })} />
        <NumberRow label={t('studio.modelDistance')} value={camera.distance ?? 1} min={0.1} max={20} step={0.1} unit="×" onChange={(v) => setCamera({ distance: v })} />
        {shownBytes !== undefined && shownBytes > MODEL_LIMITS.shownBytes ? (
          <div role="alert" className={NOTE}>
            <Icon name="info" size="sm" />
            <span className="min-w-0 break-words">{t('studio.modelTooHeavy', { mb: Math.ceil(shownBytes / 1048576), limit: MODEL_LIMITS.shownBytes / 1048576 })}</span>
          </div>
        ) : null}
      </section>
    ) : null

  return (
    <section aria-label={t('studio.objectMake')} className="flex min-w-0 flex-col gap-sp-2">
      <Segmented
        label={t('source.modes')}
        spread
        items={[
          { value: 'make' as const, icon: 'wand', text: t('source.make') },
          { value: 'up' as const, icon: 'upload', text: t('source.up') },
        ]}
        value={mode}
        onChange={setMode}
      />
      {problem ? (
        <div role="alert" className={NOTE}>
          <Icon name="info" size="sm" />
          <span className="min-w-0 break-words">{problem}</span>
        </div>
      ) : null}
      {mode === 'make' ? makePane : upPane}
      {lookPane}
    </section>
  )
}
