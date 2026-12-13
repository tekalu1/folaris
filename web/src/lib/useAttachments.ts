import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MAX_ATTACHMENTS, attachmentKind } from '@shared/attachments'
import type { AttachmentKind, AttachmentRef } from '@shared/types'
import { api, uploadAttachment } from './api'

export interface AttachmentDraft {
  key: string
  name: string
  kind: AttachmentKind
  bytes: number
  id?: string
  state?: 'sending' | 'failed'
  progress: number
  preview?: string
  error?: string
  overflow?: boolean
}

interface Options {
  initial?: readonly AttachmentRef[]
  onChange?: (ids: string[]) => void
  discard?: boolean
}

let sequence = 0

function storedOf(ref: AttachmentRef): AttachmentDraft {
  return { key: ref.id, name: ref.name, kind: ref.kind, bytes: ref.bytes, id: ref.id, progress: 1 }
}

type Settled = AttachmentDraft & { id: string }

function settled(items: readonly AttachmentDraft[]): Settled[] {
  return items.filter((d): d is Settled => Boolean(d.id) && !d.state)
}

function previewable(file: File): boolean {
  return /^(?:image|video)\//.test(file.type)
}

export function useAttachments(projectId: string, options: Options = {}) {
  const { initial, discard = false } = options
  const [items, setItems] = useState<AttachmentDraft[]>(() => (initial ?? []).map(storedOf))
  const latest = useRef(items)
  const onChange = useRef(options.onChange)
  const urls = useRef(new Set<string>())
  const dirty = useRef(false)
  const reported = useRef('')

  useEffect(() => {
    latest.current = items
    onChange.current = options.onChange
  })

  const patchItem = useCallback((key: string, change: Partial<AttachmentDraft>) => {
    setItems((prev) => prev.map((d) => (d.key === key ? { ...d, ...change } : d)))
  }, [])

  const forget = useCallback((url: string | undefined) => {
    if (!url) return
    URL.revokeObjectURL(url)
    urls.current.delete(url)
  }, [])

  const initialKey = initial ? initial.map((ref) => ref.id).join(',') : null
  useEffect(() => {
    if (!initial || initialKey === null) return
    reported.current = initialKey
    setItems((prev) => {
      const byId = new Map(prev.flatMap((d) => (d.id ? [[d.id, d] as const] : [])))
      return [...initial.map((ref) => byId.get(ref.id) ?? storedOf(ref)), ...prev.filter((d) => !d.id)]
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey])

  useEffect(() => {
    if (!dirty.current) return
    dirty.current = false
    const ids = settled(items).map((d) => d.id)
    const key = ids.join(',')
    if (key === reported.current) return
    reported.current = key
    onChange.current?.(ids)
  }, [items])

  useEffect(() => {
    const created = urls.current
    return () => {
      for (const url of created) URL.revokeObjectURL(url)
      created.clear()
    }
  }, [])

  const add = useCallback(
    (files: readonly File[]) => {
      let room = MAX_ATTACHMENTS - latest.current.filter((d) => d.state !== 'failed').length
      const fresh = files.map((file) => {
        const over = room <= 0
        room -= 1
        const preview = !over && previewable(file) ? URL.createObjectURL(file) : undefined
        if (preview) urls.current.add(preview)
        const draft: AttachmentDraft = {
          key: `local-${++sequence}`,
          name: file.name,
          kind: attachmentKind(file.name, file.type),
          bytes: file.size,
          state: over ? 'failed' : 'sending',
          progress: 0,
          preview,
          overflow: over || undefined,
        }
        return { draft, file }
      })
      setItems((prev) => [...prev, ...fresh.map((f) => f.draft)])
      for (const { draft, file } of fresh) {
        if (draft.overflow) continue
        uploadAttachment(projectId, file, (view) => patchItem(draft.key, { progress: view.size > 0 ? view.offset / view.size : 0 }))
          .then((id) => {
            if (!latest.current.some((d) => d.key === draft.key)) {
              void api.deleteAttachments(projectId, [id]).catch(() => undefined)
              return
            }
            dirty.current = true
            patchItem(draft.key, { id, state: undefined, progress: 1 })
          })
          .catch((e: unknown) => patchItem(draft.key, { state: 'failed', error: e instanceof Error ? e.message : undefined }))
      }
    },
    [projectId, patchItem],
  )

  const remove = useCallback(
    (key: string) => {
      const item = latest.current.find((d) => d.key === key)
      if (!item) return
      forget(item.preview)
      if (item.id && !item.state) {
        dirty.current = true
        if (discard) void api.deleteAttachments(projectId, [item.id]).catch(() => undefined)
      }
      setItems((prev) => prev.filter((d) => d.key !== key))
    },
    [projectId, discard, forget],
  )

  const clear = useCallback(() => {
    for (const d of latest.current) forget(d.preview)
    setItems([])
  }, [forget])

  const refs = useMemo<AttachmentRef[]>(() => settled(items).map(({ id, name, kind, bytes }) => ({ id, name, kind, bytes })), [items])
  const busy = items.some((d) => d.state === 'sending')

  return { items, refs, busy, add, remove, clear }
}
