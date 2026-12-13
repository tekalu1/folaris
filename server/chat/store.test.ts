import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, expect, it, vi } from 'vitest'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-chat-store-'))
process.env.FOLARIS_DATA_DIR = dataDir
const { createChat: createChatIn, readChat, updateChat } = await import('./store')
const { activity } = await import('../lib/activity')

// A chat belongs to a video, and a video's directory exists before anything is saved into it.
const createChat = async (projectId: string, title: string) => {
  await fs.mkdir(path.join(dataDir, 'projects', projectId), { recursive: true })
  return createChatIn(projectId, title)
}

afterEach(() => vi.restoreAllMocks())
afterAll(async () => {
  if (path.dirname(path.resolve(dataDir)) !== path.resolve(os.tmpdir()) ||
      !path.basename(dataDir).startsWith('shorts-chat-store-')) throw new Error('Unexpected cleanup path')
  await fs.rm(dataDir, { recursive: true, force: true })
})

it.skipIf(process.platform !== 'win32')('retries a locked chat file before saving the agent session', async () => {
  const chat = await createChat('p-retry', 'Review')
  const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(
    Object.assign(new Error('file temporarily locked'), { code: 'EPERM' }),
  )

  await expect(updateChat(chat.projectId, chat.id, { agentSessionId: 'session-1' }))
    .resolves.toMatchObject({ agentSessionId: 'session-1' })
  expect(rename).toHaveBeenCalledTimes(2)
  expect(await readChat(chat.projectId, chat.id)).toMatchObject({ agentSessionId: 'session-1' })
})

it('preserves both patches when a title and session are saved concurrently', async () => {
  const chat = await createChat('p-concurrent', 'Original')
  await Promise.all([
    updateChat(chat.projectId, chat.id, { title: 'Renamed' }),
    updateChat(chat.projectId, chat.id, { agentSessionId: 'session-2' }),
    updateChat(chat.projectId, chat.id, {}),
  ])
  expect(await readChat(chat.projectId, chat.id)).toMatchObject({
    title: 'Renamed', agentSessionId: 'session-2',
  })
})

it('saves the agent session even after the turn was cancelled', async () => {
  const chat = await createChat('p-cancelled', 'Original')
  const controller = new AbortController()
  controller.abort()
  await activity.run({ projectId: chat.projectId, signal: controller.signal, report: () => {} },
    () => updateChat(chat.projectId, chat.id, { agentSessionId: 'session-4' }))
  expect(await readChat(chat.projectId, chat.id)).toMatchObject({ agentSessionId: 'session-4' })
})

it('removes a failed temporary file and allows the next queued update', async () => {
  const chat = await createChat('p-failure', 'Original')
  vi.spyOn(fs, 'rename').mockRejectedValueOnce(
    Object.assign(new Error('disk full'), { code: 'ENOSPC' }),
  )
  const failed = updateChat(chat.projectId, chat.id, { title: 'Failed' })
  const recovered = updateChat(chat.projectId, chat.id, { agentSessionId: 'session-3' })
  await Promise.all([
    expect(failed).rejects.toMatchObject({ code: 'ENOSPC' }),
    expect(recovered).resolves.toMatchObject({ title: 'Original', agentSessionId: 'session-3' }),
  ])
  expect(await fs.readdir(path.join(dataDir, 'projects', chat.projectId, 'chats')))
    .toEqual([`${chat.id}.json`])
})
