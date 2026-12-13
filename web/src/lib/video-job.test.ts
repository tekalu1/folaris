import { expect, it, vi } from 'vitest'
import type { VideoJob } from '@shared/types'
import { ApiError, followVideoJob } from './api'

const job = (status: VideoJob['status'], extra: Partial<VideoJob> = {}): VideoJob => ({
  id: 'j1', status, prompt: 'p', durationSec: 4, model: 'mock', provider: 'mock', fromImage: false,
  startedAt: '2026-09-30T00:00:00.000Z', updatedAt: '2026-09-30T00:00:00.000Z', elapsedSec: 0, ...extra,
})
const sleep = async () => {}

it('follows a job from the provisional state to the finished clip, telling each step', async () => {
  const states = [job('running', { phase: 'generating' }), job('running', { phase: 'downloading' }), job('done', { clip: { id: 'c1' } as VideoJob['clip'] })]
  const fetchJob = vi.fn(async () => states.shift()!)
  const seen: string[] = []
  const last = await followVideoJob('p1', job('queued'), { fetchJob, sleep, onUpdate: (j) => seen.push(`${j.status}:${j.phase ?? ''}`) })
  expect(last.status).toBe('done')
  expect(last.clip?.id).toBe('c1')
  expect(seen).toEqual(['running:generating', 'running:downloading', 'done:'])
  expect(fetchJob).toHaveBeenCalledWith('p1', 'j1')
})

it('hands back a failed job instead of throwing, so its message can be shown', async () => {
  const failed = job('failed', { error: { code: 'video_failed', message: 'Video failed.' } })
  const last = await followVideoJob('p1', job('running'), { fetchJob: async () => failed, sleep })
  expect(last.error?.message).toBe('Video failed.')
})

it('does not poll a job that is already over', async () => {
  const fetchJob = vi.fn()
  expect((await followVideoJob('p1', job('cancelled'), { fetchJob, sleep })).status).toBe('cancelled')
  expect(fetchJob).not.toHaveBeenCalled()
})

it('rides out a dropped connection a few times — the job goes on without us — but not a real error', async () => {
  const answers: (VideoJob | Error)[] = [new ApiError('Connection failed.', 'offline', 0), new ApiError('Connection failed.', 'offline', 0), job('done')]
  const ridden = await followVideoJob('p1', job('running'), { fetchJob: async () => { const a = answers.shift()!; if (a instanceof Error) throw a; return a }, sleep })
  expect(ridden.status).toBe('done')
  await expect(followVideoJob('p1', job('running'), { fetchJob: async () => { throw new ApiError('Missing', 'not_found', 404) }, sleep })).rejects.toMatchObject({ code: 'not_found' })
})

it('stops following when the screen is left', async () => {
  const abort = new AbortController()
  const fetchJob = vi.fn(async () => job('running'))
  const result = followVideoJob('p1', job('running'), { fetchJob, sleep: async () => abort.abort(), signal: abort.signal })
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
})
