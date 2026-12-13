import { describe, expect, it } from 'vitest'
import type { ChatEvent } from '@shared/types'
import { chatOrder } from './chatOrder'

const question: ChatEvent = { type: 'assistant', id: 'q', at: '', text: 'Audience.', final: true }
const user: ChatEvent = { type: 'user', id: 'u', at: '', text: 'Next' }
const choices: ChatEvent = {
  type: 'tool', id: 't', at: '', tool: 'show', status: 'done', label: '',
  show: { id: 's', title: 'Who', pick: true, items: [] },
}

describe("chat ordering", () => {
  it("places early suggestions after text", () => {
    const second = { ...choices, id: 't2' }
    const more = { ...question, id: 'q2', final: false }
    const events = Object.freeze([user, choices, question, second, more])
    expect(chatOrder(events)).toEqual([user, question, more, choices, second])
  })

  it("respects message boundaries", () => {
    const board = { ...choices, show: { ...choices.show!, pick: false } }
    const events: ChatEvent[] = [choices, user, board, question, choices, { type: 'cancelled', id: 'c', at: '' }, question]
    expect(chatOrder(events)).toEqual(events)
  })
})
