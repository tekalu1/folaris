import { expect, it } from 'vitest'
import type { ChatEvent } from '../types'
import { thinkingLine } from './thinking'

const at = '2026-09-21T10:00:00.000Z'
const user: ChatEvent = { type: 'user', id: 'u1', at, text: 'Write script' }
const answer: ChatEvent = { type: 'assistant', id: 'a1', at, text: 'Written.', final: true }
const tool = (status: 'running' | 'done'): ChatEvent => ({
  type: 'tool',
  id: 't1',
  at,
  tool: 'save_script',
  label: status === 'running' ? 'Saving script' : 'Script saved',
  status,
})

it('says only that it is crowded while the turn waits for room on the server', () => {
  expect(thinkingLine([user], true, at, true)).toEqual({ waiting: true, startedAt: at })
  expect(thinkingLine([user], false, at, true)).toBeNull()
})

it('says nothing while no turn is running', () => {
  expect(thinkingLine([user], false, at)).toBeNull()
  expect(thinkingLine([], false, at)).toBeNull()
})

it('thinks from the moment the message is sent, before any event comes back', () => {
  expect(thinkingLine([], true, at)).toEqual({ waiting: false, startedAt: at })
  expect(thinkingLine([user], true, at)).toEqual({ waiting: false, startedAt: at })
})

it('counts from the turn, and falls back to the last event when the turn has no clock', () => {
  expect(thinkingLine([user], true, '2026-09-21T09:59:00.000Z')?.startedAt).toBe(
    '2026-09-21T09:59:00.000Z',
  )
  expect(thinkingLine([user], true, null)?.startedAt).toBe(at)
  expect(thinkingLine([], true, null)?.startedAt).toBeUndefined()
})

it('steps aside for the card of a tool that is running — it says the same thing itself', () => {
  expect(thinkingLine([user, tool('running')], true, at)).toBeNull()
})

it('borrows the tool card wording when something was written under it', () => {
  expect(thinkingLine([user, tool('running'), answer], true, at)).toEqual({
    label: 'Saving script',
    startedAt: at,
  })
})

it('thinks again once the tool is done', () => {
  expect(thinkingLine([user, tool('done')], true, at)).toEqual({ waiting: false, startedAt: at })
  expect(thinkingLine([user, tool('done'), answer], true, at)).toEqual({ waiting: false, startedAt: at })
})

it('stays out of the way while the answer itself is still being written', () => {
  const delta: ChatEvent = { type: 'assistant', id: 'a1', at, text: 'Write', final: false }
  expect(thinkingLine([user, delta], true, at)).toBeNull()
  expect(thinkingLine([user, { ...delta, final: true }], true, at)).toEqual({ waiting: false, startedAt: at })
})

it('is gone after an error or a cancellation, because the turn is over', () => {
  const failed: ChatEvent = { type: 'error', id: 'e1', at, text: 'Failed.' }
  expect(thinkingLine([user, failed], false, at)).toBeNull()
  expect(thinkingLine([user, { type: 'cancelled', id: 'c1', at }], false, at)).toBeNull()
})
