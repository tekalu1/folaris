import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { activity, type ActivityUpdate } from './activity'
import { readChatReply } from './chat-stream'

let log: MockInstance<typeof console.error>
beforeEach(() => { log = vi.spyOn(console, 'error').mockImplementation(() => undefined) })
afterEach(() => { log.mockRestore() })

const encoder = new TextEncoder()
function response(text: string) {
  const bytes = encoder.encode(text)
  return new Response(new ReadableStream({ start(controller) {
    for (let index = 0; index < bytes.length; index += 3) controller.enqueue(bytes.slice(index, index + 3))
    controller.close()
  } }), { headers: { 'content-type': 'text/event-stream' } })
}
describe('research streaming', () => {
  it('assembles Japanese across UTF-8 and CRLF boundaries and keeps citations', async () => {
    const updates: ActivityUpdate[] = []
    const res = response(': OPENROUTER PROCESSING\r\n\r\ndata: {"choices":[{"delta":{"content":"Japanese"}}]}\r\n\r\ndata: {"choices":[{"delta":{"annotations":[{"type":"url_citation"}]},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]\r\n\r\n')
    const reply = await activity.run({ projectId: 'test', report: u => updates.push(u) }, () => readChatReply(res, new AbortController().signal, 1000))
    expect(reply.choices?.[0].message).toEqual({ content: 'Japanese', annotations: [{ type: 'url_citation' }] })
    expect(updates[0].contentLastReceivedAt).toBeUndefined()
    expect(updates.some(u => u.phase === 'receiving')).toBe(true)
  })
  it('rejects a provider error inside an HTTP 200 stream', async () => {
    await expect(readChatReply(response('data: {"error":{"message":"failed"}}\n\n'), new AbortController().signal, 1000)).rejects.toMatchObject({ code: 'research_failed' })
  })
  it('preserves an actionable model error inside a successful HTTP stream', async () => {
    await expect(readChatReply(response('data: {"error":{"code":404,"message":"private upstream details"}}\n\n'), new AbortController().signal, 1000, { model: 'vendor/model' })).rejects.toMatchObject({ code: 'model_unavailable', message: expect.stringContaining('vendor/model') })
  })
  it('also reads a bare `{message,type,code}` error inside a stream, naming the service', async () => {
    const res = response('data: {"message":"Wrong API Key","type":"invalid_request_error","param":"api_key","code":"wrong_api_key"}\n\n')
    const err = await readChatReply(res, new AbortController().signal, 1000, { model: 'qwen-3.8-27b', service: 'openrouter', label: 'llm/openrouter' }).catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'research_failed', userMessage: expect.stringContaining('qwen-3.8-27b') })
    expect((err as Error).message).not.toContain('Wrong API Key')
  })
  it('does not save a connection that ended without completion', async () => {
    await expect(readChatReply(response('data: {"id":"gen-cut","choices":[{"delta":{"content":"partial"}}]}\n\n'), new AbortController().signal, 1000, { model: 'vendor/model', label: 'llm/openrouter' })).rejects.toMatchObject({ code: 'incomplete_reply', status: 502 })
    expect(log).toHaveBeenCalledTimes(1)
    expect(String(log.mock.calls[0][0])).toMatch(/^\[llm\/openrouter\] .*"model":"vendor\/model".*"id":"gen-cut"/)
    expect(String(log.mock.calls[0][0])).not.toContain('partial')
  })
  it('tells an output limit apart, with the usage OpenRouter sends last, and logs it without the content', async () => {
    const res = response(
      'data: {"id":"gen-1","provider":"Fireworks","choices":[{"delta":{"content":"Partial body"},"finish_reason":"length","native_finish_reason":"max_tokens"}]}\n\n' +
      'data: {"id":"gen-1","provider":"Fireworks","choices":[{"delta":{"content":""},"finish_reason":"length","native_finish_reason":"max_tokens"}],"usage":{"prompt_tokens":900,"completion_tokens":4096,"completion_tokens_details":{"reasoning_tokens":4096}}}\n\n' +
      'data: [DONE]\n\n')
    const err = await readChatReply(res, new AbortController().signal, 1000, { model: 'deepseek/deepseek-v4.1-flash:online', label: 'research/openrouter' }).catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'output_limit', status: 502, userMessage: expect.stringContaining('output limit') })
    const details = { model: 'deepseek/deepseek-v4.1-flash:online', provider: 'Fireworks', id: 'gen-1', finish_reason: 'length', native_finish_reason: 'max_tokens', usage: { prompt_tokens: 900, completion_tokens: 4096, reasoning_tokens: 4096 } }
    expect((err as Error).cause).toEqual(details)
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0][0]).toBe(`[research/openrouter] Incomplete response ${JSON.stringify(details)}`)
  })
  it('explains a content filter stop separately', async () => {
    await expect(readChatReply(response('data: {"choices":[{"delta":{"content":"x"},"finish_reason":"content_filter"}]}\n\ndata: [DONE]\n\n'), new AbortController().signal, 1000)).rejects.toMatchObject({ code: 'content_filtered', status: 502 })
    expect(String(log.mock.calls[0][0])).toContain('"finish_reason":"content_filter"')
  })
  it('keeps the generic message for any other unfinished reason', async () => {
    await expect(readChatReply(response('data: {"choices":[{"delta":{"content":"x"},"finish_reason":"error"}]}\n\ndata: [DONE]\n\n'), new AbortController().signal, 1000)).rejects.toMatchObject({ code: 'incomplete_reply', userMessage: 'Incomplete response. Try again.' })
    expect(log).toHaveBeenCalledTimes(1)
  })
  it('applies the same check to a non-streamed reply', async () => {
    const res = new Response(JSON.stringify({ id: 'gen-2', choices: [{ message: { content: 'x' }, finish_reason: 'length' }] }), { headers: { 'content-type': 'application/json' } })
    await expect(readChatReply(res, new AbortController().signal, 1000)).rejects.toMatchObject({ code: 'output_limit' })
    expect(String(log.mock.calls[0][0])).toContain('"id":"gen-2"')
  })
  it('interrupts a stalled body when the user cancels', async () => {
    const stop = new AbortController()
    const res = new Response(new ReadableStream(), { headers: { 'content-type': 'text/event-stream' } })
    const pending = readChatReply(res, stop.signal, 1000)
    stop.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('times out stalled content after it has started', async () => {
    const res = new Response(new ReadableStream({ start(controller) {
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'))
    } }), { headers: { 'content-type': 'text/event-stream' } })
    await expect(readChatReply(res, new AbortController().signal, 15)).rejects.toMatchObject({ code: 'response_idle' })
  })
})
