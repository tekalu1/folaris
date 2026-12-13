import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-llm-log-'))
process.env.FOLARIS_DATA_DIR = dataDir

const { activity } = await import('./activity')
const { loggedCall, withLlmPurpose } = await import('./llm-log')
const { AppError } = await import('./errors')

afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true })
})

async function lines(projectId: string): Promise<Record<string, unknown>[]> {
  const raw = await fs.readFile(path.join(dataDir, 'projects', projectId, 'llm.jsonl'), 'utf8')
  return raw.trim().split('\n').map((line) => JSON.parse(line))
}

const inTool = async <T>(projectId: string, fn: () => Promise<T>): Promise<T> => {
  // The video's directory exists before its tools run; the log never makes it.
  await fs.mkdir(path.join(dataDir, 'projects', projectId), { recursive: true })
  return activity.run({ projectId, report: () => undefined }, fn)
}

describe('llm.jsonl', () => {
  it('records one line per call, for the video the running tool works on, with the purpose named above it', async () => {
    const reply = await inTool('p-log-1', () =>
      withLlmPurpose('script', async () => {
        const first = await loggedCall({ provider: 'openrouter', model: 'm1', system: 'SYS', user: [{ role: 'user', content: 'Write' }] }, async () => 'Draft')
        // The innermost name wins: a review inside the script's work is a review.
        await withLlmPurpose('script_review', () =>
          loggedCall({ provider: 'openrouter', model: 'm1', system: 'REVIEW', user: 'Read' }, async () => '{"scores":{}}'),
        )
        return first
      }),
    )
    expect(reply).toBe('Draft')
    const [draft, review] = await lines('p-log-1')
    expect(draft).toMatchObject({ purpose: 'script', provider: 'openrouter', model: 'm1', system: 'SYS', user: 'Write', reply: 'Draft' })
    expect(typeof draft.ms).toBe('number')
    expect(typeof draft.at).toBe('string')
    expect(review).toMatchObject({ purpose: 'script_review', system: 'REVIEW', user: 'Read' })
  })

  it('keeps a whole conversation when there was more than one turn', async () => {
    const conversation = [
      { role: 'user', content: 'Write' },
      { role: 'assistant', content: 'Draft' },
      { role: 'user', content: 'Fix' },
    ]
    await inTool('p-log-2', () => withLlmPurpose('script_rewrite', () => loggedCall({ provider: 'anthropic', model: 'm', system: 'S', user: conversation }, async () => 'Fixed')))
    expect((await lines('p-log-2'))[0].user).toEqual(conversation)
  })

  it('records a failed call with its code, and hands the failure back untouched', async () => {
    const failure = new AppError('model_timeout', 'Timeout', 504)
    await expect(
      inTool('p-log-3', () => withLlmPurpose('beats', () => loggedCall({ provider: 'cerebras', model: 'm', system: 'S', user: 'u' }, async () => { throw failure }))),
    ).rejects.toBe(failure)
    const [entry] = await lines('p-log-3')
    expect(entry).toMatchObject({ purpose: 'beats', error: 'model_timeout' })
    expect(entry).not.toHaveProperty('reply')
  })

  it('writes nothing outside a tool, and never fails the call when it cannot write', async () => {
    expect(await loggedCall({ provider: 'p', model: 'm', system: 's', user: 'u' }, async () => 'ok')).toBe('ok')
    await expect(fs.readdir(path.join(dataDir, 'projects'))).resolves.not.toContain('undefined')

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    // An id no project can have: the path is refused, the call still answers.
    expect(await inTool('../escape', () => loggedCall({ provider: 'p', model: 'm', system: 's', user: 'u' }, async () => 'ok'))).toBe('ok')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('llm.jsonl'), expect.anything())
    warn.mockRestore()
  })
})
