import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-tools-'))
process.env.FOLARIS_DATA_DIR = dataDir
// Never touch a paid API or a local CLI from the test suite, whatever .env says.
process.env.LLM_PROVIDER = 'mock'
process.env.IMAGE_PROVIDER = 'mock'
delete process.env.ANTHROPIC_API_KEY
delete process.env.SONIOX_API_KEY
delete process.env.GEMINI_API_KEY
delete process.env.OPENROUTER_API_KEY

const { pictureGroups } = await import('../../shared/pictures')
const { createProjectDir, readArtifact, saveArtifact } = await import('../artifacts/store')
const { projectStatus } = await import('../artifacts/index')
const { linkBeatsToSentences } = await import('./beats')
const {
  editScript,
  generateImage,
  readProject,
  setBrief: setBriefTool,
  research,
  setBrief,
  splitBeats,
  synthesize,
  saveScript,
  setBeats,
  updateBeat,
} = await import('./index')
const { mockScript } = await import('../local-agent/mock')

/** The agent's part in a test: a stand-in script, saved the way the agent saves one. */
async function writeScript(ctx: { projectId: string }, _input: object = {}) {
  const brief = await readArtifact(ctx.projectId, 'brief')
  const facts = (await readArtifact(ctx.projectId, 'research'))?.body.facts.map((f) => f.id) ?? []
  return saveScript(ctx, { sentences: mockScript(brief!.body, facts) })
}

afterAll(async () => {
  // A work can start a WAV tidy-up in the background when it is opened
  // Wait for it before deleting the folder: on Windows, unlinking a
  // file ffmpeg still has open fails with EBUSY.
  const { whenVoiceTidyIdle } = await import('../artifacts/voice-format')
  await whenVoiceTidyIdle()
  await fs.rm(dataDir, { recursive: true, force: true })
})

let seq = 0
async function project(): Promise<{ projectId: string }> {
  const projectId = `p-tools-${++seq}`
  await createProjectDir(projectId)
  const ctx = { projectId }
  await setBrief(ctx, { theme: 'Morning walk benefits', targetSec: 30 })
  return ctx
}

/** A project whose scenes stage is finished: beats, every picture, every voice. */
async function scenes(): Promise<{ projectId: string }> {
  const ctx = await project()
  await writeScript(ctx, {})
  await splitBeats(ctx)
  await generateImage(ctx, {})
  await synthesize(ctx, {})
  const stage = (await projectStatus(ctx.projectId)).stages.find((s) => s.kind === 'beats')!
  expect(stage.state).toBe('done')
  return ctx
}

describe('the script', () => {
  it("resets mappings on remake", async () => {
    const ctx = await project()
    const brief = (await readArtifact(ctx.projectId, 'brief'))!.body
    await saveArtifact(ctx.projectId, { kind: 'brief', producedBy: { tool: 'test' }, body: {
      ...brief, references: [{ id: 'r', kind: 'video', title: 'Morning', by: 'user', at: '2026-01-01',
        policies: [{ id: 'p', instruction: 'Lead with conclusion', target: '1', sourceSceneIds: ['a'] }] }],
    } })
    const sentences = [{ text: 'Morning walk.' }, { text: 'Start at the door.', factIds: ['r'] }]
    const key = { refId: 'r', policyId: 'p' }
    await saveScript(ctx, { sentences, referenceUses: [{ ...key, lines: [1] }] })
    await expect(saveScript(ctx, { sentences })).rejects.toMatchObject({ code: 'bad_policy' })
    await editScript(ctx, { sentences: [{ id: 's2' }] })
    expect(await readProject(ctx, { what: 'script' })).toMatchObject({ referenceUses: [{ outcome: { removed: true } }] })
    await saveScript(ctx, { sentences, referenceUses: [{ ...key, lines: [2] }] })
    await splitBeats(ctx)
    const beats = (await readArtifact(ctx.projectId, 'beats'))!.body.beats
    expect(beats.some(b => b.sentenceId === 's2')).toBe(true)
    await setBeats(ctx, { beats: [...beats].reverse() })
    expect(await readProject(ctx, { what: 'script' })).toMatchObject({
      referenceUses: [{ outcome: { sentenceIds: ['s2'] } }], sentences: [{ factIds: [] }, { factIds: [] }],
    })
    await setBeats(ctx, { beats: beats.filter(b => b.sentenceId !== 's2') })
    expect(await readProject(ctx, { what: 'script' })).toMatchObject({ referenceUses: [{ outcome: { removed: true } }] })
  })

  it('makes again only the scene whose row changed, when the chat asks for everything', async () => {
    const ctx = await scenes()
    const beats = await readArtifact(ctx.projectId, 'beats')
    const spoken = beats!.body.beats.find((b) => b.kind === 'main' && b.narration.trim())!
    const pictures = (await readArtifact(ctx.projectId, 'assets'))!.body.items
    const voices = (await readArtifact(ctx.projectId, 'audio'))!.body.items
    await updateBeat(ctx, { beatId: spoken.id, narration: 'New script.' })

    expect((await generateImage(ctx, {})).done).toBeUndefined()
    expect(Number((await synthesize(ctx, {})).done)).toBe(1)
    const afterVoices = (await readArtifact(ctx.projectId, 'audio'))!.body.items
    expect(afterVoices[spoken.id].hash).not.toBe(voices[spoken.id].hash)
    expect(afterVoices[spoken.id].said).toBe('New script.')
    for (const id of Object.keys(voices).filter((id) => id !== spoken.id)) expect(afterVoices[id]).toEqual(voices[id])
    expect((await readArtifact(ctx.projectId, 'assets'))!.body.items).toEqual(pictures)
    expect((await projectStatus(ctx.projectId)).stages.find((s) => s.kind === 'beats')?.state).toBe('done')
  })
  it('keeps research and script current when only the voice changes', async () => {
    const ctx = await scenes()
    const before = await readArtifact(ctx.projectId, 'script')
    await setBrief(ctx, { voiceId: 'mock-b' })
    const status = await projectStatus(ctx.projectId)
    expect(status.stages.find((s) => s.kind === 'script')?.state).toBe('done')
    expect(status.stages.find((s) => s.kind === 'beats')?.state).toBe('stale')
    expect((await readArtifact(ctx.projectId, 'script'))?.version).toBe(before?.version)
  })
  it('makes again only the scene given its own voice, and the same one again when it goes back to the work voice', async () => {
    const ctx = await scenes()
    const spoken = (await readArtifact(ctx.projectId, 'beats'))!.body.beats.find((b) => b.kind === 'main' && b.narration.trim())!
    const pictures = (await readArtifact(ctx.projectId, 'assets'))!.body.items
    const voices = (await readArtifact(ctx.projectId, 'audio'))!.body.items

    expect((await updateBeat(ctx, { beatId: spoken.id, voiceId: 'mock-b' })).ok).toBe(true)
    expect((await readArtifact(ctx.projectId, 'beats'))!.body.beats.find((b) => b.id === spoken.id)?.voiceId).toBe('mock-b')
    expect((await projectStatus(ctx.projectId)).stages.find((s) => s.kind === 'beats')?.state).toBe('stale')
    expect(Number((await synthesize(ctx, {})).done)).toBe(1)
    const own = (await readArtifact(ctx.projectId, 'audio'))!.body.items
    expect(own[spoken.id].hash).not.toBe(voices[spoken.id].hash)
    for (const id of Object.keys(voices).filter((id) => id !== spoken.id)) expect(own[id]).toEqual(voices[id])
    expect((await readArtifact(ctx.projectId, 'assets'))!.body.items).toEqual(pictures)
    expect((await projectStatus(ctx.projectId)).stages.find((s) => s.kind === 'beats')?.state).toBe('done')

    // An empty voice id goes back to the work's voice: that scene alone is made again, and lands on the first hash.
    await updateBeat(ctx, { beatId: spoken.id, voiceId: '' })
    expect((await readArtifact(ctx.projectId, 'beats'))!.body.beats.find((b) => b.id === spoken.id)?.voiceId).toBeUndefined()
    expect(Number((await synthesize(ctx, {})).done)).toBe(1)
    expect((await readArtifact(ctx.projectId, 'audio'))!.body.items[spoken.id].hash).toBe(voices[spoken.id].hash)
  })
  it('keeps a scene with its own voice when the work voice changes', async () => {
    const ctx = await scenes()
    const spoken = (await readArtifact(ctx.projectId, 'beats'))!.body.beats.filter((b) => b.kind === 'main' && b.narration.trim())
    const own = spoken[0]!
    await updateBeat(ctx, { beatId: own.id, voiceId: 'mock-a' })
    await synthesize(ctx, {})
    const before = (await readArtifact(ctx.projectId, 'audio'))!.body.items
    await setBrief(ctx, { voiceId: 'mock-b' })
    const made = Number((await synthesize(ctx, {})).done)
    expect(made).toBe(spoken.length - 1)
    const after = (await readArtifact(ctx.projectId, 'audio'))!.body.items
    expect(after[own.id]).toEqual(before[own.id])
    expect(after[spoken[1]!.id].hash).not.toBe(before[spoken[1]!.id].hash)
  })
  it('does not make any voice again for its volume: the work volume and a scene volume both play at export', async () => {
    const ctx = await scenes()
    const voices = (await readArtifact(ctx.projectId, 'audio'))!.body.items
    const spoken = (await readArtifact(ctx.projectId, 'beats'))!.body.beats.find((b) => b.kind === 'main' && b.narration.trim())!
    await setBrief(ctx, { gainDb: 3 })
    expect((await readArtifact(ctx.projectId, 'brief'))!.body.voice.gainDb).toBe(3)
    await updateBeat(ctx, { beatId: spoken.id, voiceGainDb: -4 })
    expect((await readArtifact(ctx.projectId, 'beats'))!.body.beats.find((b) => b.id === spoken.id)?.voiceGainDb).toBe(-4)
    expect((await projectStatus(ctx.projectId)).stages.find((s) => s.kind === 'beats')?.state).toBe('done')
    expect((await readArtifact(ctx.projectId, 'audio'))!.body.items).toEqual(voices)
    // 0 puts the volume back (nothing is kept in the artifacts).
    await setBrief(ctx, { gainDb: 0 })
    await updateBeat(ctx, { beatId: spoken.id, voiceGainDb: 0 })
    expect((await readArtifact(ctx.projectId, 'brief'))!.body.voice.gainDb).toBeUndefined()
    expect((await readArtifact(ctx.projectId, 'beats'))!.body.beats.find((b) => b.id === spoken.id)?.voiceGainDb).toBeUndefined()
  })
  it('keeps a direction memo on the scene without making anything again; empty removes it, and it is capped', async () => {
    const ctx = await scenes()
    const voices = (await readArtifact(ctx.projectId, 'audio'))!.body.items
    const spoken = (await readArtifact(ctx.projectId, 'beats'))!.body.beats.find((b) => b.kind === 'main' && b.narration.trim())!
    const memo = (id: string) => readArtifact(ctx.projectId, 'beats').then((a) => a!.body.beats.find((b) => b.id === id)?.direction)
    expect((await updateBeat(ctx, { beatId: spoken.id, direction: '  Close up, Pause  ' })).ok).toBe(true)
    expect(await memo(spoken.id)).toBe('Close up, Pause')
    expect((await projectStatus(ctx.projectId)).stages.find((x) => x.kind === 'beats')?.state).toBe('done')
    expect((await readArtifact(ctx.projectId, 'audio'))!.body.items).toEqual(voices)
    await updateBeat(ctx, { beatId: spoken.id, direction: 'a'.repeat(300) })
    expect(await memo(spoken.id)).toHaveLength(200)
    await updateBeat(ctx, { beatId: spoken.id, direction: '' })
    expect(await memo(spoken.id)).toBeUndefined()
  })
  it('writes sentences with no facts when nothing was researched: the research is only a reference', async () => {
    const ctx = await project()
    const result = await writeScript(ctx, {})
    expect(result.ok).toBe(true)

    const script = await readArtifact(ctx.projectId, 'script')
    expect(script?.body.sentences.length).toBeGreaterThan(4)
    expect(script?.body.sentences.every((s) => s.factIds.length === 0)).toBe(true)
    expect(script?.inputs.research).toBeUndefined()
    for (const sentence of script!.body.sentences) {
      expect(sentence.text).toMatch(/[.!?]$/u)
    }
  })

  it('carries the fact ids through when research came first', async () => {
    const ctx = await project()
    const found = await research(ctx, {})
    expect(found.summary).toBe('Sources: 2 · Facts: 3')

    await writeScript(ctx, {})
    const script = await readArtifact(ctx.projectId, 'script')
    const cited = script!.body.sentences.flatMap((s) => s.factIds)
    expect([...new Set(cited)].sort()).toEqual(['f1', 'f2', 'f3'])
    // The script is now built on the research, and says so.
    const researchArtifact = await readArtifact(ctx.projectId, 'research')
    expect(script?.inputs.research).toBe(researchArtifact?.hash)
  })

  it("researches a video", async () => {
    const ctx = await project()
    const brief = (await readArtifact(ctx.projectId, 'brief'))!
    await saveArtifact(ctx.projectId, { kind: 'brief', body: { ...brief.body, research: false } as typeof brief.body, producedBy: { tool: 'test' } })
    expect((await research(ctx, {})).summary).toBe('Sources: 2 · Facts: 3')
    expect(await readProject(ctx, { what: 'brief' })).not.toHaveProperty('brief.research')
  })
})

describe('split_beats', () => {
  it('keeps the link back to the sentence each beat came from', async () => {
    const ctx = await project()
    await writeScript(ctx, {})
    const result = await splitBeats(ctx)
    expect(result.ok).toBe(true)

    const script = await readArtifact(ctx.projectId, 'script')
    const beats = await readArtifact(ctx.projectId, 'beats')
    const ids = new Set(script!.body.sentences.map((s) => s.id))
    expect(beats!.body.beats.length).toBeGreaterThan(0)
    for (const beat of beats!.body.beats) {
      expect(beat.sentenceId && ids.has(beat.sentenceId)).toBe(true)
      // The instruction half only: no picture, no voice, no length.
      expect(Object.keys(beat.asset)).toEqual(['query'])
      expect(beat).not.toHaveProperty('durationSec')
    }
  })
})

describe('linkBeatsToSentences', () => {
  it('matches one to one', () => {
    const sentences = [
      { id: 's1', text: 'First.', factIds: [] },
      { id: 's2', text: 'Second.', factIds: [] },
    ]
    const linked = linkBeatsToSentences(
      [{ narration: 'First.' }, { narration: 'Second.' }],
      sentences,
    )
    expect(linked.map((s) => s?.id)).toEqual(['s1', 's2'])
  })

  it('lets two beats share the sentence they were split out of', () => {
    const sentences = [
      { id: 's1', text: 'Long line, Splits in two.', factIds: [] },
      { id: 's2', text: 'Next line.', factIds: [] },
    ]
    const linked = linkBeatsToSentences(
      [{ narration: 'Long line, ' }, { narration: 'Splits in two.' }, { narration: 'Next line.' }],
      sentences,
    )
    expect(linked.map((s) => s?.id)).toEqual(['s1', 's1', 's2'])
  })

  it('moves on once the pieces have said the whole sentence, even if the next piece also appears in it', () => {
    const sentences = [
      { id: 's1', text: 'Raw chicken is , very risky.', factIds: [] },
      { id: 's2', text: 'risky.', factIds: [] },
    ]
    const linked = linkBeatsToSentences(
      [{ narration: 'Raw chicken is , ' }, { narration: 'very risky.' }, { narration: 'risky.' }],
      sentences,
    )
    expect(linked.map((s) => s?.id)).toEqual(['s1', 's1', 's2'])
  })
})

describe('editing a row puts only that scene out of date', () => {
  it('a sentence edit is refused once there are scenes, and leaves them done', async () => {
    const ctx = await scenes()
    const script = await readArtifact(ctx.projectId, 'script')
    const first = script!.body.sentences[0]
    await expect(editScript(ctx, { sentenceId: first.id, text: 'New first sentence.' }))
      .rejects.toMatchObject({ code: 'scenes_exist', status: 409 })

    const status = await projectStatus(ctx.projectId)
    expect(status.stages.find((s) => s.kind === 'beats')?.state).toBe('done')
    expect(status.stages.find((s) => s.kind === 'script')?.state).toBe('done')
  })

  // The pictures and the voices are not stages of their own, so what a row
  // change moves is the scenes stage — and its list names the scenes and what
  // each of them needs (server/artifacts/remake.ts).
  it('changing one picture instruction lists that sentence’s picture, not its voice', async () => {
    const ctx = await scenes()
    const beats = await readArtifact(ctx.projectId, 'beats')
    const first = beats!.body.beats[0]
    await updateBeat(ctx, { beatId: first.id, query: 'Change picture' })

    const stage = (await projectStatus(ctx.projectId)).stages.find((s) => s.kind === 'beats')!
    expect(stage.state).toBe('stale')
    expect(stage.remake?.map((s) => s.beatId)).toContain(first.id)
    expect(stage.remake?.every((s) => s.picture && !s.voice && s.why.join() === 'picture')).toBe(true)
    expect(stage.reason).toBe(`Scenes to remake: ${stage.remake!.length}`)
  })

  it('changing the words lists that one scene’s voice', async () => {
    const ctx = await scenes()
    const beats = await readArtifact(ctx.projectId, 'beats')
    const second = beats!.body.beats[1]
    await updateBeat(ctx, { beatId: second.id, narration: 'Different topic.' })

    const stage = (await projectStatus(ctx.projectId)).stages.find((s) => s.kind === 'beats')!
    expect(stage.state).toBe('stale')
    expect(stage.remake).toEqual([{ beatId: second.id, picture: false, voice: true, why: ['words'] }])
    expect(stage.reason).toBe('Scenes to remake: 1')
  })
})

describe('re-running a finished stage', () => {
  it('changes nothing when nothing upstream moved', async () => {
    const ctx = await project()
    await writeScript(ctx, {})
    const before = await readArtifact(ctx.projectId, 'script')
    await writeScript(ctx, {})
    const after = await readArtifact(ctx.projectId, 'script')
    // The same script saved again hashes the same, and the version must not
    // move: a no-op is a no-op.
    expect(after?.version).toBe(before?.version)
  })

  it('makes only the pictures that are missing, and says why it made none', async () => {
    const ctx = await project()
    await writeScript(ctx, {})
    await splitBeats(ctx)
    const first = await generateImage(ctx, {})
    expect(Number(first.done)).toBeGreaterThan(0)
    const beats = (await readArtifact(ctx.projectId, 'beats'))!.body.beats
    const again = await generateImage(ctx, {})
    expect(again.summary).toBe(`${pictureGroups(beats).length} images up to date`)
  })
})

describe("generation after rewriting", () => {
  it("handles full scene replacement", async () => {
    const ctx = await scenes()
    const before = (await readArtifact(ctx.projectId, 'beats'))!.body.beats.map((b) => b.id)

    await setBeats(ctx, {
      beats: [
        { kind: 'main', narration: 'Alternate first sentence.', asset: { query: 'Morning park' } },
        { kind: 'main', narration: 'Alternate second sentence.', asset: { query: 'Walker' } },
        { kind: 'main', narration: 'Alternate third sentence.', asset: { query: 'Sunrise' } },
      ],
    })

    const beats = (await readArtifact(ctx.projectId, 'beats'))!.body.beats
    expect(beats.map((b) => b.id)).not.toEqual(before)

    const strayPictures = await readArtifact(ctx.projectId, 'assets')
    const strayVoices = await readArtifact(ctx.projectId, 'audio')
    expect(Object.keys(strayPictures?.body.items ?? {})).toEqual([])
    expect(Object.keys(strayVoices?.body.items ?? {})).toEqual([])

    const pictures = await generateImage(ctx, { beatIds: [] })
    const voices = await synthesize(ctx, { beatIds: [] })
    expect(Number(pictures.done)).toBe(beats.filter((b) => b.kind === 'main').length)
    expect(Number(voices.done)).toBe(beats.filter((b) => b.narration.trim()).length)

    const stage = (await projectStatus(ctx.projectId)).stages.find((s) => s.kind === 'beats')!
    expect(stage.state).toBe('done')
  }, 60_000)

  it("reuses unchanged scenes", async () => {
    const ctx = await scenes()
    const beats = (await readArtifact(ctx.projectId, 'beats'))!.body.beats
    const pictures = await generateImage(ctx, { beatIds: [] })
    const voices = await synthesize(ctx, { beatIds: [] })
    expect(pictures.summary).toBe(`${pictureGroups(beats).length} images up to date`)
    expect(voices.summary).toBe(`${beats.filter((b) => b.narration.trim()).length} scenes already have audio`)
  }, 60_000)
})

describe('events.jsonl', () => {
  it('records every tool call with the version it produced', async () => {
    const ctx = await project()
    await writeScript(ctx, {})
    const raw = await fs.readFile(
      path.join(dataDir, 'projects', ctx.projectId, 'events.jsonl'),
      'utf8',
    )
    const lines = raw.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>)
    const write = lines.find((l) => l.tool === 'save_script')!
    expect(write.result).toMatchObject({ kind: 'script', to: 1 })
    expect(typeof write.ms).toBe('number')
  })
})

describe('read', () => {
  it('numbers the scenes the way a person counts them, and gives their ids', async () => {
    const ctx = await project()
    await writeScript(ctx, {})
    await splitBeats(ctx)

    const beats = (await readProject(ctx, { what: 'beats' })) as {
      beats: { n: number; id: string; narration: string; image: boolean }[]
      summary: string
    }
    expect(beats.beats[0].n).toBe(1)
    expect(beats.beats.map((b) => b.n)).toEqual(beats.beats.map((_, i) => i + 1))
    // the agent has no other way to learn that scenes have ids at all.
    const third = beats.beats[2]
    expect(third.id).toMatch(/^b/)
    expect(third.image).toBe(false)

    const script = (await readProject(ctx, { what: 'script' })) as {
      sentences: { n: number; id: string }[]
    }
    expect(script.sentences[0].n).toBe(1)
  })

  it('says so instead of failing when the stage has not happened yet', async () => {
    const ctx = await project()
    const answer = (await readProject(ctx, { what: 'beats' })) as { missing?: boolean }
    expect(answer.missing).toBe(true)
  })
})

describe('set_brief', () => {
  it('refuses a voice that does not exist', async () => {
    const ctx = await project()
    // An agent doing something else entirely will pass `voiceId: "default"`,
    // and nothing downstream notices until the voice stage fails minutes later.
    await expect(setBriefTool(ctx, { voiceId: 'default' })).rejects.toThrow(/voice/)
    const brief = await readArtifact(ctx.projectId, 'brief')
    expect(brief?.body.voice.voiceId).not.toBe('default')
  })

  it('takes a voice the provider actually lists', async () => {
    const ctx = await project()
    const result = await setBriefTool(ctx, { voiceId: 'mock-b' })
    expect(result.ok).toBe(true)
    const brief = await readArtifact(ctx.projectId, 'brief')
    expect(brief?.body.voice.voiceId).toBe('mock-b')
  })
})
