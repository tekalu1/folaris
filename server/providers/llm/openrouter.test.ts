import fs from 'node:fs/promises'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { activity, type ActivityUpdate } from '../../lib/activity'
import { resetSettingsCatalogue } from '../openrouter-models'
import { getLlm } from './index'
import { openrouterLlm } from './openrouter'
import { READER_SYSTEM, readerPrompt } from './shared'
import { withLlmPurpose } from '../../lib/llm-log'

// A call made inside a tool is written to the video's llm.jsonl: a directory of the test's own.
const dataDir = await vi.hoisted(async () => {
  const os = await import('node:os')
  const nodePath = await import('node:path')
  const dir = await (await import('node:fs/promises')).mkdtemp(nodePath.join(os.tmpdir(), 'shorts-openrouter-'))
  process.env.FOLARIS_DATA_DIR = dir
  return dir
})
afterAll(async () => { await fs.rm(dataDir, { recursive: true, force: true }) })

const selection = vi.hoisted(() => ({ models: {textModel:'qwen/qwen3.8-flash',imageModel:'meta/muse-image'} }))
vi.mock('../../settings', () => {
  const envRow = () => ({ id: 'or-env', name: 'OpenRouter Environment', kind: 'openrouter',
    baseUrl: process.env.OPENROUTER_BASE_URL||'https://openrouter.ai/api/v1', key: process.env.OPENROUTER_API_KEY })
  return {modelOverrides:()=>selection.models, modelSettings:()=>selection.models,
    savedRoles:()=>({}),
    roleSelection:()=>({connection: envRow(), model: selection.models.textModel}),
    envConnection:()=>({...envRow(), keyTail:''})}
})
const requests: Record<string, unknown>[] = []
let replies: string[]
let status: number
const encoder = new TextEncoder()

beforeEach(() => {
  resetSettingsCatalogue()
  requests.length = 0
  replies = [JSON.stringify({topic:'Star colors',unclear:[]})]
  status = 200
  vi.stubEnv('OPENROUTER_API_KEY', 'private-test-key')
  vi.stubEnv('LLM_PROVIDER', 'cli')
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith('/models')) return new Response(JSON.stringify({data:[{id:selection.models.textModel,supported_parameters:['response_format','reasoning'],reasoning:{supports_max_tokens:true}}]}))
    requests.push(JSON.parse(String(init?.body)))
    if (status !== 200) return new Response('private upstream details', {status})
    const content = replies.shift()
    return new Response(new ReadableStream({start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})}\n\ndata: [DONE]\n\n`))
      controller.close()
    }}), {headers:{'content-type':'text/event-stream'}})
  }))
})
afterEach(() => {vi.unstubAllGlobals(); vi.unstubAllEnvs()})

it('uses the saved model through the API even if the legacy environment selected CLI', () => {
  expect(getLlm()).toBe(openrouterLlm)
  vi.stubEnv('LLM_PROVIDER', 'mock')
  expect(getLlm().name).toBe('mock')
})
it('streams with a reasoning budget, no agent tools and no output cap, reporting what arrives', async () => {
  const updates: ActivityUpdate[] = []
  replies = [JSON.stringify({topic:'Star colors',unclear:[]})]
  expect(await activity.run({projectId:'test',report:u=>updates.push(u)},()=>openrouterLlm.askReader('Stars have different colors.'))).toEqual({topic:'Star colors',fixes:[],unclear:[]})
  expect(requests[0]).toMatchObject({model:selection.models.textModel,stream:true,reasoning:{max_tokens:1024}})
  expect(requests[0]).not.toHaveProperty('max_tokens')
  expect(requests[0]).not.toHaveProperty('tools')
  expect(updates.some(update=>update.phase==='receiving')).toBe(true)
})
it('shows the first reader the narration alone, and reads its answer', async () => {
  await fs.mkdir(path.join(dataDir,'projects','p-reader'),{recursive:true})
  replies = [JSON.stringify({topic:'Star color video', fixes:[{sentence:1, what:'Meaning of colors unclear', why:'No explanation'}], unclear:['「Color difference」 is unclear']})]
  const answer = await activity.run({projectId:'p-reader',report:()=>undefined},()=>withLlmPurpose('ask_reader',()=>openrouterLlm.askReader('Stars have different colors.')))
  expect(answer).toEqual({topic:'Star color video', fixes:[{sentence:1, what:'Meaning of colors unclear', why:'No explanation'}], unclear:['「Color difference」 is unclear']})
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({response_format:{type:'json_object'},messages:[{role:'system',content:READER_SYSTEM},{role:'user',content:readerPrompt('Stars have different colors.')}]})
  const [line] = (await fs.readFile(path.join(dataDir,'projects','p-reader','llm.jsonl'),'utf8')).trim().split('\n').map(l => JSON.parse(l))
  expect(line).toMatchObject({purpose:'ask_reader',provider:'openrouter'})
})
it('lets image-way choices use the model s full output as well', async () => {
  replies = [JSON.stringify({b1:{way:'web',en:'star'}})]
  expect(await openrouterLlm.imageWays!([{id:'b1',query:'Star'}])).toEqual({b1:{way:'web',en:'star'}})
  expect(requests[0]).toMatchObject({response_format:{type:'json_object'}})
  expect(requests[0]).not.toHaveProperty('max_tokens')
})
it('takes the storyboard in one request, and reads the script rather than a sentence the model wrote', async () => {
  // Not a fact check: nothing is refused and nothing is asked again. The
  // script is what gets read aloud; a line the storyboard made up in its place
  // (it has added one after splitting a sentence) is not.
  const beats = JSON.stringify({beats:[{narration:'2024 year100 stars shine.',caption:[{text:'100 stars',color:'white'}],query:'Stars'}]})
  replies = [beats]
  const out = await openrouterLlm.storyboard('Stars have different colors.')
  expect(out.map((b) => b.narration)).toEqual(['Stars have different colors.'])
  expect(requests).toHaveLength(1)
  expect(requests[0]).not.toHaveProperty('max_tokens')
})
it('returns an actionable unavailable-model error instead of a JSON parsing error', async () => {
  status = 404
  await expect(openrouterLlm.askReader('Stars have different colors.')).rejects.toMatchObject({code:'model_unavailable'})
  expect(requests).toHaveLength(1)
})
it('does not send a generation after cancellation', async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(openrouterLlm.askReader('Stars have different colors.',controller.signal)).rejects.toMatchObject({name:'AbortError'})
  expect(requests).toHaveLength(0)
})
