import { expect, it } from 'vitest'
import { replyError, serviceError, streamErrorCode } from './openrouter-error'

it.each([
  [400, 'model_request'], [401, 'model_auth'], [402, 'model_credit'],
  [403, 'model_forbidden'], [404, 'model_unavailable'], [422, 'model_request'],
  [429, 'model_rate_limit'], [503, 'research_failed'],
])('distinguishes upstream HTTP %i from an unreadable reply', (status, code) => {
  expect(serviceError(Number(status), 'vendor/model')).toMatchObject({ code, status: 502 })
})
it('accepts numeric stream errors without returning raw provider content', () => {
  expect(streamErrorCode({code:'402',message:'secret'})).toBe(402)
  expect(streamErrorCode({code:'quota_exceeded',message:'secret'})).toBe(502)
  expect(serviceError(streamErrorCode({code:403,message:'secret'})).message).not.toContain('secret')
})
it('names the service the key or credit belongs to', () => {
  expect(serviceError(401).userMessage).toContain('OpenRouter authentication failed. Check the API key')
  expect(serviceError(402, 'vendor/model').userMessage).toContain('OpenRouter quota')
})
it('finds an error wrapped in `error` or sent bare, and nothing in a normal chunk', () => {
  expect(replyError({ error: { code: 429 } })).toEqual({ code: 429 })
  const bare = { message: 'Wrong API Key', type: 'invalid_request_error', param: 'api_key', code: 'wrong_api_key' }
  expect(replyError(bare)).toBe(bare)
  expect(replyError({ choices: [{ delta: { content: 'x' } }] })).toBeUndefined()
})
