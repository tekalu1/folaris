import type { BriefBody, Chat, ChatEvent } from '../../shared/types'
import { readArtifact } from '../artifacts/store'
import { newEventId, nowIso } from '../chat/store'
import { userMessageOf } from '../lib/errors'
import type { ReaderAnswer } from '../providers/index'
import type { ToolCtx } from '../tools/context'
import {
  askReader,
  generateImage,
  render,
  saveNotes,
  saveScript,
  setBrief,
  splitBeats,
  synthesize,
} from '../tools/index'
import { hasReaderFixes } from '../tools/reader'
import { type AgentBridge, type ProjectContext, registerBridge } from './bridge'
import { isAutoRequest, isPlanRequest } from './plan-request'
import { isStudioRequest } from './studio-request'


type Plan = { keyword: RegExp; run: (ctx: ToolCtx) => Promise<unknown>; reply: string }

const THEME_QUESTION = 'Enter a topic for your video.'

const MOCK_BRIEF: ['audience' | 'tone' | 'look', string][] = [
  ['audience', 'People living alone'],
  ['tone', 'Gentle and slow'],
  ['look', 'Watercolor'],
]
const NAMES = { audience: 'Audience', tone: 'Tone', look: 'Visual style' } as const

/**
 * A stand-in script: an opening with the theme's subject in it, a stock middle
 * that cites the stand-in notes, and a closing question, about five seconds a
 * sentence. It has a real script's length and shape, not its storytelling.
 */
export function mockScript(brief: Pick<BriefBody, 'theme' | 'targetSec'>, factIds: string[] = []): { text: string; factIds: string[] }[] {
  const subject = [...(brief.theme.trim().split('\n')[0].replace(/[。、？?！!]+$/u, '') || 'This story')].slice(0, 12).join('')
  const middle = [
    'Let us start with something familiar.',
    'Think about your daily routine.',
    'Try setting aside a few minutes in the morning.',
    'Small steps are easier to try.',
    'Take time to find what works for you.',
  ]
  const total = Math.max(4, Math.round((brief.targetSec > 0 ? brief.targetSec : 30) / 5))
  const lines = [{ text: `${subject} is worth a closer look.`, factIds: [] as string[] }]
  for (let i = 0; lines.length < total - 1; i++) {
    lines.push({ text: middle[i % middle.length], factIds: factIds.length ? [factIds[i % factIds.length]] : [] })
  }
  lines.push({ text: 'What first step would you take?', factIds: [] })
  return lines
}

async function writePlan(ctx: ToolCtx, auto = false): Promise<string> {
  const brief = await readArtifact(ctx.projectId, 'brief')
  if (!brief) return 'Video brief not found.'
  if (!brief.body.theme.trim()) return THEME_QUESTION
  const hadScenes = ((await readArtifact(ctx.projectId, 'beats'))?.body.beats.length ?? 0) > 0
  if (auto) {
    const empty = Object.fromEntries(MOCK_BRIEF.filter(([key]) => !(brief.body[key] ?? '').trim()))
    if (Object.keys(empty).length) await setBrief(ctx, empty)
    if (hadScenes) return 'Brief completed. The script already has scenes and was left unchanged.'
  }

  if (hadScenes) {
    await saveNotes(ctx, { notes: [{ text: 'Starting small helps build a habit (mock fact).', url: 'https://example.com/mock-notes' }] })
    // One after the other: each opens the video's one run, so the second of two
    // called at once would be refused as busy.
    await generateImage(ctx, {})
    await synthesize(ctx, {})
    return 'Regenerated images and audio for edited scenes only.'
  }

  const saved = await saveNotes(ctx, {
    plan: `“${brief.body.theme.trim().split('\n')[0]}” in one key point (mock plan).`,
    notes: [
      { text: `${brief.body.theme.trim().split('\n')[0]} has several interpretations (mock fact).`, url: 'https://example.com/mock-notes', title: 'Sample source', quote: 'Sample quote' },
      { text: 'Starting small helps build a habit (mock fact).', url: 'https://example.com/mock-notes' },
    ],
    replace: true,
  })
  const factIds = ((saved as { added?: { fact: string }[] }).added ?? []).map((a) => a.fact)
  await saveScript(ctx, {
    sentences: mockScript(brief.body, factIds),
    referenceUses: brief.body.references?.flatMap(ref => (ref.policies ?? []).map(policy => ({
      refId: ref.id, policyId: policy.id, reason: 'Fixed sample text does not use the reference structure.',
    }))),
  })
  // The same rule as the real agent: read it back once, and fix only on the
  // reader's concrete lines. `unclear` is shown, never acted on.
  const reviewed = await askReader(ctx)
  const reader = reviewed.reader as ReaderAnswer | undefined
  const fixes = reader && hasReaderFixes(reader) ? reader.fixes.length : 0
  return fixes > 0
    ? `Draft ready. Review comments: ${fixes}. Choose which changes to make.`
    : 'Draft ready. No changes suggested.'
}

async function assembleStudio(ctx: ToolCtx): Promise<string> {
  if (!(await readArtifact(ctx.projectId, 'script'))) await writePlan(ctx)
  const hadScenes = ((await readArtifact(ctx.projectId, 'beats'))?.body.beats.length ?? 0) > 0
  if (!hadScenes) await splitBeats(ctx)
  await synthesize(ctx, {})
  return 'Scenes and narration ready. Images are text placeholders.'
}

const PLANS: Plan[] = [
  {
    keyword: /scene|split/i,
    run: (ctx) => splitBeats(ctx),
    reply: 'Scenes ready.',
  },
  {
    keyword: /image|photo|picture/i,
    run: (ctx) => generateImage(ctx, {}),
    reply: 'Images ready.',
  },
  {
    keyword: /voice|narrat|audio/i,
    run: (ctx) => synthesize(ctx, {}),
    reply: 'Narration ready.',
  },
  {
    keyword: /video|render|export/i,
    run: (ctx) => render(ctx),
    reply: 'Video ready.',
  },
]

function say(text: string): ChatEvent {
  return { type: 'assistant', id: newEventId(), at: nowIso(), text, final: true }
}

const mockBridge: AgentBridge = {
  name: 'mock',

  async ensureSession(chat: Chat, _project: ProjectContext): Promise<string> {
    return chat.agentSessionId ?? `mock-${chat.id}`
  },

  async runTurn(
    chat: Chat,
    text: string,
    sink: (event: ChatEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const ctx: ToolCtx = { projectId: chat.projectId, chatId: chat.id, signal, turnStartedAt: Date.now() }
    try {
      // The tools narrate themselves into the chat, so there is nothing to
      // repeat here beyond one closing sentence.
      if (isAutoRequest(text)) {
        const said = text.split('\n\n').slice(1).join('\n\n').trim()
        const brief = await readArtifact(ctx.projectId, 'brief')
        if (brief && !brief.body.theme.trim() && said) await setBrief(ctx, { theme: said })
        sink(say(await writePlan(ctx, true)))
        return
      }
      if (isStudioRequest(text)) {
        sink(say(await assembleStudio(ctx)))
        return
      }
      if (isPlanRequest(text) || /script/i.test(text)) {
        sink(say(await writePlan(ctx)))
        return
      }
      if (/ask about the theme/i.test(text)) {
        sink(say(THEME_QUESTION))
        return
      }
      if (/ask about one empty field/i.test(text)) {
        const brief = (await readArtifact(ctx.projectId, 'brief'))?.body
        const next = MOCK_BRIEF.find(([key]) => !(brief?.[key] ?? '').trim())
        sink(say(!brief?.theme.trim() ? THEME_QUESTION : next ? `${NAMES[next[0]]} — what would you like?` : 'Brief complete.'))
        return
      }
      const plan = PLANS.find((p) => p.keyword.test(text))
      if (!plan) {
        sink(say('Ask me to write a script, split it into scenes, create images or make a video.'))
        return
      }
      await plan.run(ctx)
      sink(say(plan.reply))
    } catch (err) {
      if (signal.aborted) return
      sink({ type: 'error', id: newEventId(), at: nowIso(), text: userMessageOf(err) })
    }
  },
}

registerBridge(mockBridge)
