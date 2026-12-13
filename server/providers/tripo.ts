import fs from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '../lib/errors'

const MODEL = 'v3.1-20260211'

export function tripoAvailable(): boolean {
  return !!process.env.TRIPO_API_KEY?.trim()
}

interface TaskReply {
  code?: number
  message?: string
  data?: {
    task_id?: string
    status?: string
    error_message?: string
    output?: { model_url?: string }
    credits_consumed?: number
    cost_amount?: string
    currency?: string
    files_expired?: boolean
  }
}

interface TripoReady {
  url: string
  costUsd?: number
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    const stop = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', stop, { once: true })
  })

function key(): string {
  const value = process.env.TRIPO_API_KEY?.trim()
  if (!value) throw new AppError('no_way', 'Set TRIPO_API_KEY first.', 400)
  return value
}
const baseUrl = (): string => (process.env.TRIPO_BASE_URL?.trim() || 'https://openapi.tripo3d.ai/v3').replace(/\/+$/, '')

async function taskJson(apiKey: string, pathName: string, init: RequestInit, signal?: AbortSignal): Promise<TaskReply> {
  const res = await fetch(`${baseUrl()}${pathName}`, {
    ...init,
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    signal,
  })
  const body = (await res.json().catch(() => ({}))) as TaskReply
  if (!res.ok || (body.code !== undefined && body.code !== 0)) {
    throw new AppError('provider_failed', `Tripo generation failed (${body.message ?? `HTTP ${res.status}`}).`, 502)
  }
  return body
}

async function submitTripoTask(prompt: string, signal?: AbortSignal): Promise<string> {
  const made = await taskJson(key(), '/generation/text-to-model', {
    method: 'POST',
    body: JSON.stringify({
      prompt,
      model: MODEL,
      texture: true,
      pbr: true,
      smart_low_poly: true,
      face_limit: 2000,
    }),
  }, signal)
  const taskId = made.data?.task_id
  if (!taskId) throw new AppError('bad_reply', 'Missing Tripo task_id.', 502)
  return taskId
}

async function waitTripoTask(taskId: string, signal?: AbortSignal): Promise<TripoReady> {
  const timeoutMs = Number(process.env.TRIPO_TIMEOUT_MS ?? 180_000)
  const pollMs = Math.max(10, Number(process.env.TRIPO_POLL_MS ?? 2_000))
  const deadline = Date.now() + (Number.isFinite(timeoutMs) ? timeoutMs : 180_000)
  let task: TaskReply['data'] | undefined
  for (;;) {
    const got = await taskJson(key(), `/tasks/${encodeURIComponent(taskId)}`, { method: 'GET' }, signal)
    task = got.data
    if (task?.status === 'success') break
    if (task?.status === 'failed' || task?.status === 'cancelled' || task?.status === 'banned' || task?.status === 'expired') {
      throw new AppError('provider_failed', `Tripo generation failed (${task.error_message ?? task.status}).`, 502)
    }
    if (Date.now() >= deadline) throw new AppError('provider_timeout', 'Tripo timed out.', 504)
    await sleep(pollMs, signal)
  }
  if (task?.files_expired === true) throw new AppError('provider_failed', 'Tripo download expired after seven days.', 502)
  const url = task?.output?.model_url
  if (!url) throw new AppError('bad_reply', 'Missing Tripo GLB URL.', 502)
  const amount = Number(task?.cost_amount)
  const credits = task?.credits_consumed
  const usd = task?.currency === 'USD' && Number.isFinite(amount) ? amount : typeof credits === 'number' ? credits * 0.01 : undefined
  return { url, costUsd: usd }
}

export async function downloadTripoGlb(url: string, target: string, maxBytes: number, signal?: AbortSignal): Promise<number> {
  const res = await fetch(url, { signal })
  if (!res.ok) throw new AppError('provider_failed', `Tripo GLB download failed (${res.status}).`, 502)
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new AppError('too_large', `Tripo GLB too large (limit ${Math.round(maxBytes / 1_000_000)} MB).`, 502)
  }
  if (!res.body) throw new AppError('bad_reply', 'Invalid Tripo GLB.', 502)
  await fs.mkdir(path.dirname(target), { recursive: true })
  const out = await fs.open(target, 'w')
  let bytes = 0
  try {
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBytes) throw new AppError('too_large', `Tripo GLB too large (limit ${Math.round(maxBytes / 1_000_000)} MB).`, 502)
      await out.write(value)
    }
  } catch (err) {
    await out.close().catch(() => undefined)
    await fs.rm(target, { force: true }).catch(() => undefined)
    throw err
  }
  await out.close()
  return bytes
}

export async function generateTripoGlb(
  prompt: string,
  target: string,
  signal?: AbortSignal,
  onTask?: (taskId: string) => void | Promise<void>,
  maxBytes = 100_000_000,
): Promise<{ taskId: string; costUsd?: number }> {
  const taskId = await submitTripoTask(prompt, signal)
  await onTask?.(taskId)
  return resumeTripoGlb(taskId, target, signal, maxBytes)
}

export async function resumeTripoGlb(taskId: string, target: string, signal?: AbortSignal, maxBytes = 100_000_000): Promise<{ taskId: string; costUsd?: number }> {
  const ready = await waitTripoTask(taskId, signal)
  await downloadTripoGlb(ready.url, target, maxBytes, signal)
  return { taskId, costUsd: ready.costUsd }
}
