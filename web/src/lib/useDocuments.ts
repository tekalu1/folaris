import { useCallback, useEffect, useRef, useState } from 'react'
import i18next from 'i18next'
import type { DocumentsView } from '@shared/types'
import { ApiError, api, uploadAttachment } from './api'

const POLL_MS = 1000

export interface PendingUpload {
  key: string
  name: string
  sent: number
  size: number
  error?: string
}

function messageOf(e: unknown): string {
  return e instanceof ApiError ? e.message : i18next.t('api.failed')
}

const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name)

function documentsBusy(view: DocumentsView | null): boolean {
  if (!view) return false
  const status = view.reading.status
  return status === 'extracting' || status === 'reading' || status === 'verifying' || view.documents.some((d) => d.status === 'extracting')
}

export function useDocuments(projectId: string, active: boolean) {
  const [view, setView] = useState<DocumentsView | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [uploads, setUploads] = useState<PendingUpload[]>([])
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const chain = useRef<Promise<void>>(Promise.resolve())
  const polling = useRef(false)
  const asked = useRef(0)
  const shown = useRef(0)

  const take = useCallback(async (ask: () => Promise<DocumentsView>) => {
    const seq = ++asked.current
    const next = await ask()
    if (seq > shown.current) {
      shown.current = seq
      setView(next)
      setLoadError(null)
    }
    return next
  }, [])

  const load = useCallback(async () => {
    if (polling.current) return
    polling.current = true
    try {
      await take(() => api.documents(projectId))
    } catch (e) {
      setLoadError(messageOf(e))
    } finally {
      polling.current = false
    }
  }, [projectId, take])

  useEffect(() => {
    setView(null)
    setUploads([])
    setError(null)
  }, [projectId])

  useEffect(() => {
    if (active) void load()
  }, [active, load])

  const busy = documentsBusy(view)
  useEffect(() => {
    if (!active || !busy) return
    const timer = window.setInterval(() => void load(), POLL_MS)
    return () => window.clearInterval(timer)
  }, [active, busy, load])

  const readingNow = view?.reading.status === 'reading' || view?.reading.status === 'verifying'
  useEffect(() => {
    if (!readingNow) setCancelling(false)
  }, [readingNow])

  const sendOne = useCallback(
    async (file: File, key: string) => {
      const pdf = new File([file], file.name, { type: 'application/pdf' })
      try {
        const attachmentId = await uploadAttachment(projectId, pdf, (session) =>
          setUploads((list) => list.map((u) => (u.key === key ? { ...u, sent: Math.min(session.offset, u.size) } : u))),
        )
        await take(() => api.addDocument(projectId, attachmentId))
        setUploads((list) => list.filter((u) => u.key !== key))
      } catch (e) {
        setUploads((list) => list.map((u) => (u.key === key ? { ...u, error: messageOf(e) } : u)))
      }
    },
    [projectId, take],
  )

  const add = useCallback(
    (files: File[]): number => {
      const pdfs = files.filter(isPdf)
      const rows = pdfs.map((file) => ({ key: crypto.randomUUID(), name: file.name, sent: 0, size: file.size, file }))
      if (rows.length > 0) {
        setError(null)
        setUploads((list) => [...list, ...rows.map(({ file: _file, ...row }) => row)])
        for (const row of rows) chain.current = chain.current.then(() => sendOne(row.file, row.key))
      }
      return files.length - pdfs.length
    },
    [sendOne],
  )

  const dismissUpload = useCallback((key: string) => setUploads((list) => list.filter((u) => u.key !== key)), [])

  const remove = useCallback(
    async (docId: string) => {
      try {
        setError(null)
        await take(() => api.removeDocument(projectId, docId))
      } catch (e) {
        setError(messageOf(e))
      }
    },
    [projectId, take],
  )

  const start = useCallback(
    async (question: string) => {
      if (starting) return
      setStarting(true)
      setError(null)
      try {
        await take(() => api.startReading(projectId, question.trim() || undefined))
      } catch (e) {
        setError(messageOf(e))
      } finally {
        setStarting(false)
      }
    },
    [projectId, starting, take],
  )

  const cancel = useCallback(async () => {
    setCancelling(true)
    setError(null)
    try {
      await take(() => api.cancelReading(projectId))
    } catch (e) {
      setCancelling(false)
      setError(messageOf(e))
    }
  }, [projectId, take])

  return { view, loadError, uploads, error, setError, starting, cancelling, add, dismissUpload, remove, start, cancel, reload: load }
}

export type DocumentsState = ReturnType<typeof useDocuments>
