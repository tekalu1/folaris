import { describe, expect, it } from 'vitest'
import type {
  ArtifactKind,
  ArtifactOf,
  ArtifactSet,
  BeatSpec,
  StageKind,
  VoiceSetting,
} from '../../shared/types'
import { hashNarration } from '../lib/beats'
import { hashBody } from './store'
import { scenesToRemake } from './remake'
import { assetTargets, audioTargets, stageProgress, stageStatus } from './status'

/**
 * `stageStatus` is the one place the rail is decided, and it is a pure
 * function, so these are plain data tests: build a set of artifacts, say what
 * the rail should read.
 *
 * Since v2.1 the rail is five stages, not seven: the pictures and the voices
 * are folded into the scenes, which is why most of what follows is about the
 * `beats` stage answering for three artifacts at once.
 */

const voice: VoiceSetting = { provider: 'mock', speed: 1 }

function envelope<K extends ArtifactKind>(
  kind: K,
  body: unknown,
  inputs: Partial<Record<ArtifactKind, string>> = {},
  version = 1,
): ArtifactOf<K> {
  return {
    kind,
    version,
    hash: hashBody(body),
    inputs,
    producedBy: { tool: 'test', at: '2026-09-04T00:00:00.000Z' },
    body,
  } as unknown as ArtifactOf<K>
}

function beat(id: string, narration: string, query: string): BeatSpec {
  return {
    id,
    kind: 'main',
    narration,
    caption: [{ text: narration.slice(0, 6), color: 'white' }],
    asset: { query },
    factIds: [],
    transitionOut: { type: 'punch_zoom', frames: 6 },
  }
}

/** A project where every stage is finished, built the way the tools build it — without research, which is optional. */
function finished(): ArtifactSet {
  const brief = { theme: 'Morning walk', targetSec: 30, voice, title: 'Morning walk' }
  const briefE = envelope('brief', brief)
  const script = { sentences: [{ id: 's1', text: 'Morning walks feel good.', factIds: [] }] }
  const scriptE = envelope('script', script, { brief: hashBody(brief) })
  const beats = { beats: [beat('b1', 'Morning walks feel good.', 'Morning road')] }
  const beatsE = envelope('beats', beats, { script: hashBody(script) })
  const assets = {
    items: {
      b1: {
        file: 'assets/b1.png',
        source: 'generated' as const,
        status: 'ready' as const,
        queryUsed: 'Morning road',
      },
    },
  }
  const audio = {
    items: {
      b1: {
        file: 'audio/b1.wav',
        durationSec: 3.2,
        provider: 'mock' as const,
        hash: hashNarration('Morning walks feel good.', voice),
      },
    },
  }
  const assetsE = envelope('assets', assets, { beats: hashBody(beats) })
  const audioE = envelope('audio', audio, { beats: hashBody(beats) })
  const render = { file: 'out/video.mp4', durationSec: 58, renderedAt: '2026-09-04T00:00:00.000Z' }
  const renderE = envelope('render', render, {
    beats: hashBody(beats),
    assets: hashBody(assets),
    audio: hashBody(audio),
  })
  return {
    brief: briefE,
    script: scriptE,
    beats: beatsE,
    assets: assetsE,
    audio: audioE,
    render: renderE,
  } as ArtifactSet
}

/** The same project with its research, so all five stages count. */
function researched(): ArtifactSet {
  const artifacts = finished()
  const brief = artifacts.brief!.body
  const research = {
    queries: ['Morning walk'],
    sources: [
      { id: 'x1', url: 'https://e.example/1', title: 'One', domain: 'e.example', fetchedAt: '', excerpt: '' },
    ],
    facts: [{ id: 'f1', text: 'Morning light sets our clocks.', sourceIds: ['x1'] }],
  }
  artifacts.research = envelope('research', research, { brief: hashBody(brief) })
  artifacts.script = envelope('script', artifacts.script!.body, {
    brief: hashBody(brief),
    research: hashBody(research),
  })
  return artifacts
}

function stage(artifacts: ArtifactSet, kind: StageKind, running?: ArtifactKind[]) {
  return stageStatus({ artifacts, running }).stages.find((s) => s.kind === kind)!
}

function state(artifacts: ArtifactSet, kind: StageKind, running?: ArtifactKind[]): string {
  return stage(artifacts, kind, running).state
}

describe('stageStatus', () => {
  it('is five stages, in dependency order', () => {
    const status = stageStatus({ artifacts: researched() })
    expect(status.stages.map((s) => s.kind)).toEqual([
      'brief',
      'research',
      'script',
      'beats',
      'render',
    ])
    expect(status.total).toBe(5)
    expect(status.doneCount).toBe(5)
    expect(status.current).toBe('render')
  })

  it('keeps research that was never made out of the count, and does not hold the script back for it', () => {
    const status = stageStatus({ artifacts: finished() })
    // Still one of the five (its tab is always there), but not something left to do.
    expect(status.stages.map((s) => s.kind)).toContain('research')
    expect(state(finished(), 'research')).toBe('missing')
    expect(state(finished(), 'script')).toBe('done')
    expect(status.total).toBe(4)
    expect(status.doneCount).toBe(4)
    expect(status.current).toBe('render')
  })

  it('counts research while it runs, and sends the script back when the research changed before the split', () => {
    expect(stageStatus({ artifacts: finished(), running: ['research'] }).total).toBe(5)
    const artifacts = researched()
    artifacts.research = envelope('research', { ...artifacts.research!.body, facts: [] }, artifacts.research!.inputs, 2)
    expect(state(artifacts, 'script')).toBe('done')
    const unsplit: ArtifactSet = { brief: artifacts.brief, research: artifacts.research, script: artifacts.script }
    expect(state(unsplit, 'script')).toBe('stale')
  })

  it('reads a brief saved with `research` as the same brief: what was built on it stays done', () => {
    const content = { theme: 'Morning walk', targetSec: 30, title: 'Morning walk' }
    for (const [saved, recordedWith] of [
      [false, false],
      [undefined, true], // a brief written again after the switch was gone; its research was made with it on
    ] as const) {
      const artifacts = researched()
      const body = { ...content, voice, ...(saved === undefined ? {} : { research: saved }) }
      artifacts.brief = envelope('brief', body)
      const recorded = `brief-content:${hashBody({ ...content, research: recordedWith })}`
      artifacts.research = envelope('research', artifacts.research!.body, { brief: recorded })
      artifacts.script = envelope('script', artifacts.script!.body, { brief: recorded, research: artifacts.research.hash })
      expect(state(artifacts, 'research')).toBe('done')
      expect(state(artifacts, 'script')).toBe('done')
    }
    // A real change to the brief still sends them back.
    const changed = researched()
    changed.brief = envelope('brief', { ...content, voice, theme: 'Night walk' })
    changed.research = envelope('research', changed.research!.body, { brief: `brief-content:${hashBody({ ...content, research: true })}` })
    expect(state(changed, 'research')).toBe('stale')
  })

  it('reads the summaries the rail shows', () => {
    const status = stageStatus({ artifacts: researched() })
    const summary = (kind: StageKind): string =>
      status.stages.find((s) => s.kind === kind)!.summary
    expect(summary('brief')).toBe('30 s')
    expect(summary('research')).toBe('0 verified findings')
    expect(summary('script')).toBe('1 sentence')
    expect(summary('beats')).toBe('1 scene')
    expect(summary('render')).toBe('0:58')
  })

  it('marks a missing stage and points `current` at it', () => {
    const artifacts = finished()
    delete artifacts.beats
    delete artifacts.assets
    delete artifacts.audio
    const status = stageStatus({ artifacts })
    expect(state(artifacts, 'beats')).toBe('missing')
    expect(stage(artifacts, 'beats').summary).toBe('')
    expect(state(artifacts, 'render')).toBe('stale')
    expect(status.current).toBe('beats')
    expect(status.doneCount).toBe(2)
  })

  it('leaves the scenes alone when the sentences they were split from change: the rows are the script', () => {
    // Nothing saves over the sentences after the split now (server/tools/script.ts),
    // but a video edited under the old rules may have them changed.
    const artifacts = finished()
    const script = { sentences: [{ id: 's1', text: 'Revised line.', factIds: [] }] }
    artifacts.script = envelope('script', script, artifacts.script!.inputs, 2)

    const status = stageStatus({ artifacts })
    const at = (kind: StageKind) => status.stages.find((s) => s.kind === kind)!
    expect(at('script').state).toBe('done')
    expect(at('beats').state).toBe('done')
    expect(at('beats').remake).toBeUndefined()
    expect(at('render').state).toBe('done')
  })

  it('goes stale on the one row whose words changed, and on the video below it', () => {
    const artifacts = finished()
    const beats = artifacts.beats!.body
    beats.beats.push(beat('b2', 'Second line.', 'Second'))
    artifacts.assets!.body.items.b2 = { file: 'assets/b2.png', source: 'generated', status: 'ready', queryUsed: 'Second' }
    artifacts.audio!.body.items.b2 = { file: 'audio/b2.wav', durationSec: 2, provider: 'mock', hash: hashNarration('Second line.', voice) }
    beats.beats[0].narration = 'Revised line.'
    artifacts.beats = envelope('beats', beats, artifacts.beats!.inputs, 2)

    const status = stageStatus({ artifacts })
    const at = (kind: StageKind) => status.stages.find((s) => s.kind === kind)!
    expect(at('script').state).toBe('done')
    expect(at('beats').state).toBe('stale')
    expect(at('beats').reason).toBe('Scenes to remake: 1')
    expect(at('beats').remake).toEqual([{ beatId: 'b1', picture: false, voice: true, why: ['words'] }])
    // The video was built on scenes that are themselves out of date; it may
    // not claim to be finished.
    expect(at('render').state).toBe('stale')
    expect(at('render').reason).toBe('Scenes changed')
    expect(status.current).toBe('beats')
  })

  it('goes stale on every drawn picture when the look changes', () => {
    const artifacts = finished()
    artifacts.assets!.body.items.b1.lookUsed = 'Watercolor'
    artifacts.brief = envelope('brief', { ...artifacts.brief!.body, look: 'Oil painting' })
    const scenes = stage(artifacts, 'beats')
    expect(scenes.state).toBe('stale')
    expect(scenes.remake).toEqual([{ beatId: 'b1', picture: true, voice: false, why: ['look'] }])
  })

  it('reports a running stage over everything else', () => {
    expect(state(finished(), 'render', ['render'])).toBe('running')
  })

  it('counts the pictures and the voices as the scenes stage running', () => {
    expect(state(finished(), 'beats', ['assets'])).toBe('running')
    expect(state(finished(), 'beats', ['audio'])).toBe('running')
    expect(state(finished(), 'beats', ['beats'])).toBe('running')
  })

  it('carries the two bars while the scenes are being made', () => {
    const artifacts = finished()
    const beats = artifacts.beats!.body
    beats.beats.push(beat('b2', 'Second line.', 'Second'))
    artifacts.beats = envelope('beats', beats, artifacts.beats!.inputs, 2)

    const running = stage(artifacts, 'beats', ['assets'])
    expect(running.state).toBe('running')
    expect(running.progress).toEqual({
      images: { done: 1, total: 2 },
      audio: { done: 1, total: 2 },
    })
    // At rest there are no bars: the summary already says how many scenes.
    expect(stage(artifacts, 'beats').progress).toBeUndefined()
  })

  it('is stale beat by beat when one scene has no picture', () => {
    const artifacts = finished()
    const beats = artifacts.beats!.body
    beats.beats.push(beat('b2', 'Second line.', 'Second'))
    artifacts.beats = envelope('beats', beats, artifacts.beats!.inputs, 2)

    const scenes = stage(artifacts, 'beats')
    expect(scenes.state).toBe('stale')
    expect(scenes.reason).toBe('Unfinished scenes: 1')
    expect(scenes.remake).toEqual([{ beatId: 'b2', picture: true, voice: true, why: ['missing'] }])
    expect(scenes.summary).toBe('2 scenes')
    expect(stageProgress(artifacts)).toEqual({
      images: { done: 1, total: 2 },
      audio: { done: 1, total: 2 },
    })
  })

  it('says the voice is what is missing when only the voice is', () => {
    const artifacts = finished()
    const beats = artifacts.beats!.body
    beats.beats.push(beat('b2', 'Second line.', 'Second'))
    artifacts.beats = envelope('beats', beats, artifacts.beats!.inputs, 2)
    artifacts.assets = envelope('assets', {
      items: {
        ...artifacts.assets!.body.items,
        b2: { file: 'assets/b2.png', source: 'generated', status: 'ready', queryUsed: 'Second' },
      },
    })

    expect(stage(artifacts, 'beats').reason).toBe('Unfinished scenes: 1')
    expect(stage(artifacts, 'beats').remake).toEqual([{ beatId: 'b2', picture: false, voice: true, why: ['missing'] }])
  })

  it('names the instruction that changed rather than counting it as missing', () => {
    const artifacts = finished()
    const beats = artifacts.beats!.body
    beats.beats[0].asset.query = 'Change the picture'
    artifacts.beats = envelope('beats', beats, artifacts.beats!.inputs, 2)

    const scenes = stage(artifacts, 'beats')
    expect(scenes.state).toBe('stale')
    expect(scenes.reason).toBe('Scenes to remake: 1')
    expect(scenes.remake).toEqual([{ beatId: 'b1', picture: true, voice: false, why: ['picture'] }])
  })

  it('marks the video stale when one picture was replaced, and nothing else', () => {
    // The scenes stage is still perfectly fine — every picture matches the
    // instruction it was made from — but the video was drawn from the old one.
    const artifacts = finished()
    artifacts.assets = envelope(
      'assets',
      {
        items: {
          b1: {
            file: 'assets/b1-new.png',
            source: 'generated' as const,
            status: 'ready' as const,
            queryUsed: 'Morning road',
          },
        },
      },
      artifacts.assets!.inputs,
      2,
    )

    expect(state(artifacts, 'beats')).toBe('done')
    expect(state(artifacts, 'render')).toBe('stale')
    expect(stage(artifacts, 'render').reason).toBe('Images changed')
  })

  it('does not go stale when only a caption was retyped', () => {
    // The beats hash moves, but neither the picture's instruction nor the
    // words moved with it — seventeen pictures must not be thrown away for a
    // typo in a caption.
    const artifacts = finished()
    const beats = artifacts.beats!.body
    beats.beats[0].caption = [{ text: 'Rewritten', color: 'white' }]
    artifacts.beats = envelope('beats', beats, artifacts.beats!.inputs, 2)

    expect(state(artifacts, 'beats')).toBe('done')
    // The render still recorded the old beats hash, so it is the one that is
    // out of date — which is right: the caption is drawn into the video.
    expect(state(artifacts, 'render')).toBe('stale')
  })

  it('does not call the video stale for the moment a voice tidy-up is between its two writes', () => {
    // The voice tidy-up re-points an old WAV voice to its MP3 and then moves the hash the
    // render recorded. Between the two writes the audio is new and the render
    // still names the old one: someone who changed nothing must not be shown
    const artifacts = finished()
    const from = artifacts.audio!.hash
    const item = artifacts.audio!.body.items.b1
    artifacts.audio = envelope(
      'audio',
      { items: { b1: { ...item, file: 'audio/b1.mp3' } } },
      artifacts.audio!.inputs,
      2,
    )
    const to = artifacts.audio!.hash

    const renderState = (tidying?: { audio?: { from: string; to: string } }) =>
      stageStatus({ artifacts, ...(tidying ? { tidying } : {}) }).stages.find((s) => s.kind === 'render')!.state

    // The honest reading without the tidy-up: the render was made from another audio.
    expect(renderState()).toBe('stale')
    // The swap in flight is exactly the one about to be recorded.
    expect(renderState({ audio: { from, to } })).toBe('done')
    // Anything else is not hidden.
    expect(renderState({ audio: { from, to: 'another-hash' } })).toBe('stale')
  })

  it('carries the run through, so a failed button press is visible', () => {
    const run = {
      runId: 'r-1',
      stage: 'render' as const,
      startedAt: '2026-09-04T00:00:00.000Z',
      state: 'error' as const,
      error: 'Could not create video.',
    }
    expect(stageStatus({ artifacts: finished(), run }).run).toEqual(run)
    expect(stageStatus({ artifacts: finished() }).run).toBeUndefined()
  })
})


describe('scenesToRemake', () => {
  type Pictures = NonNullable<ArtifactSet['assets']>['body']['items']
  type Voices = NonNullable<ArtifactSet['audio']>['body']['items']

  /** A video split into `beats`, with the pictures and the voices given. */
  function video(beats: BeatSpec[], pictures: Pictures, voices: Voices, brief: { look?: string; voice?: VoiceSetting } = {}): ArtifactSet {
    return {
      brief: envelope('brief', { theme: 'Morning walk', targetSec: 30, title: 'Morning walk', voice: brief.voice ?? voice, ...(brief.look ? { look: brief.look } : {}) }),
      beats: envelope('beats', { beats }),
      assets: envelope('assets', { items: pictures }),
      audio: envelope('audio', { items: voices }),
    } as ArtifactSet
  }
  const drawn = (queryUsed: string, more: Partial<Pictures[string]> = {}): Pictures[string] =>
    ({ file: `${queryUsed}.png`, source: 'generated', status: 'ready', queryUsed, ...more })
  const spoken = (narration: string, setting: VoiceSetting = voice): Voices[string] =>
    ({ file: 'a.wav', durationSec: 1, provider: 'mock', hash: hashNarration(narration, setting), said: narration })

  function three(): { beats: BeatSpec[]; pictures: Pictures; voices: Voices } {
    const beats = [beat('b1', 'First.', 'Morning road'), beat('b2', 'Second.', 'Day road'), beat('b3', 'Third.', 'Night road')]
    return {
      beats,
      pictures: Object.fromEntries(beats.map((b) => [b.id, drawn(b.asset.query, { lookUsed: 'Watercolor' })])),
      voices: Object.fromEntries(beats.map((b) => [b.id, spoken(b.narration)])),
    }
  }

  it('makes nothing again when nothing changed', () => {
    const { beats, pictures, voices } = three()
    expect(scenesToRemake(video(beats, pictures, voices, { look: 'Watercolor' }))).toEqual([])
  })

  it('makes again only the scene whose row changed: its voice for the words, its picture for the instruction', () => {
    const { beats, pictures, voices } = three()
    const words = beats.map((b) => (b.id === 'b2' ? { ...b, narration: 'Revised second.' } : b))
    expect(scenesToRemake(video(words, pictures, voices, { look: 'Watercolor' }))).toEqual([
      { beatId: 'b2', picture: false, voice: true, why: ['words'] },
    ])
    const picture = beats.map((b) => (b.id === 'b3' ? { ...b, asset: { query: 'Road under stars' } } : b))
    expect(scenesToRemake(video(picture, pictures, voices, { look: 'Watercolor' }))).toEqual([
      { beatId: 'b3', picture: true, voice: false, why: ['picture'] },
    ])
  })

  it('makes nothing again for a retyped caption or a new order, and makes an added row', () => {
    const { beats, pictures, voices } = three()
    const moved = [beats[2], beats[0], { ...beats[1], caption: [{ text: 'Captions only', color: 'white' as const }] }]
    expect(scenesToRemake(video(moved, pictures, voices, { look: 'Watercolor' }))).toEqual([])
    const added = [...beats, beat('b4', 'Added line.', 'Coast road')]
    expect(scenesToRemake(video(added, pictures, voices, { look: 'Watercolor' }))).toEqual([
      { beatId: 'b4', picture: true, voice: true, why: ['missing'] },
    ])
  })

  it('makes every drawn picture again when the look changes, but not one a person chose', () => {
    const { beats, pictures, voices } = three()
    pictures.b3 = { ...pictures.b3, selectedByUser: true }
    expect(scenesToRemake(video(beats, pictures, voices, { look: 'Oil painting' }))).toEqual([
      { beatId: 'b1', picture: true, voice: false, why: ['look'] },
      { beatId: 'b2', picture: true, voice: false, why: ['look'] },
    ])
    // A picture drawn before the look was kept with it is not redrawn for it.
    const old = Object.fromEntries(Object.entries(pictures).map(([id, item]) => [id, { ...item, lookUsed: undefined }]))
    expect(scenesToRemake(video(beats, old, voices, { look: 'Oil painting' }))).toEqual([])
  })

  it('makes every voice again when the voice or its speed changes', () => {
    const { beats, pictures, voices } = three()
    const faster = { ...voice, speed: 1.2 }
    expect(scenesToRemake(video(beats, pictures, voices, { look: 'Watercolor', voice: faster }))).toEqual(
      beats.map((b) => ({ beatId: b.id, picture: false, voice: true, why: ['voice'] })),
    )
  })

  it('makes only the scene again when that scene is given its own voice, and back to the work voice', () => {
    const { beats, pictures, voices } = three()
    const own = beats.map((b) => (b.id === 'b2' ? { ...b, voiceId: 'hikari' } : b))
    expect(scenesToRemake(video(own, pictures, voices, { look: 'Watercolor' }))).toEqual([{ beatId: 'b2', picture: false, voice: true, why: ['voice'] }])
    // Spoken with its own voice, it is up to date; taking the voice off makes it again.
    const spokenOwn = { ...voices, b2: spoken(beats[1]!.narration, { ...voice, voiceId: 'hikari' }) }
    expect(scenesToRemake(video(own, pictures, spokenOwn, { look: 'Watercolor' }))).toEqual([])
    expect(scenesToRemake(video(beats, pictures, spokenOwn, { look: 'Watercolor' }))).toEqual([{ beatId: 'b2', picture: false, voice: true, why: ['voice'] }])
  })

  it('leaves a scene with its own voice alone when the work voice changes, but not when its speed does', () => {
    const { beats, pictures, voices } = three()
    const own = beats.map((b) => (b.id === 'b2' ? { ...b, voiceId: 'hikari' } : b))
    const spokenOwn = { ...voices, b2: spoken(beats[1]!.narration, { ...voice, voiceId: 'hikari' }) }
    const other = scenesToRemake(video(own, pictures, spokenOwn, { look: 'Watercolor', voice: { ...voice, voiceId: 'other' } }))
    expect(other.map((r) => r.beatId)).toEqual(['b1', 'b3'])
    const faster = scenesToRemake(video(own, pictures, spokenOwn, { look: 'Watercolor', voice: { ...voice, speed: 1.2 } }))
    expect(faster.map((r) => r.beatId)).toEqual(['b1', 'b2', 'b3'])
  })

  it('never makes a voice again for its volume, whole or per scene', () => {
    const { beats, pictures, voices } = three()
    const louder = beats.map((b) => ({ ...b, voiceGainDb: 3 }))
    expect(scenesToRemake(video(louder, pictures, voices, { look: 'Watercolor', voice: { ...voice, gainDb: -6 } }))).toEqual([])
  })

  it('reads an old voice that did not keep its words as changed words, and a scene with none as missing', () => {
    const beats = [beat('b1', 'First.', 'Morning road'), beat('b2', 'Second.', 'Night road')]
    const pictures = { b1: drawn('Morning road'), b2: drawn('Night road') }
    const artifacts = video(beats, pictures, { b1: { file: 'a.wav', durationSec: 1, provider: 'mock', hash: 'stale' } })
    expect(scenesToRemake(artifacts)).toEqual([
      { beatId: 'b1', picture: false, voice: true, why: ['words'] },
      { beatId: 'b2', picture: false, voice: true, why: ['missing'] },
    ])
    expect(audioTargets(artifacts).map((b) => b.id)).toEqual(['b1', 'b2'])
    expect(audioTargets(artifacts, { beatIds: ['b2'] }).map((b) => b.id)).toEqual(['b2'])
  })

  const sentence = (id: string, ...ids: string[]): BeatSpec[] =>
    ids.map((b) => ({ ...beat(b, `${b}  sentence.`, 'Chicken cross section'), sentenceId: id }))

  it('names one picture per sentence, not one per scene', () => {
    const beats = [...sentence('s1', 'b1', 'b2', 'b3'), ...sentence('s2', 'b4', 'b5')]
    const none = video(beats, {}, {})
    expect(assetTargets(none).map((b) => b.id)).toEqual(['b1', 'b4'])
    expect(assetTargets(none, { all: true }).map((b) => b.id)).toEqual(['b1', 'b4'])
    expect(assetTargets(none, { beatIds: ['b3'] }).map((b) => b.id)).toEqual(['b1'])
    const pictures: Pictures = Object.fromEntries(beats.map((b) => [b.id, drawn('Chicken cross section', { file: b.sentenceId === 's1' ? 'a.png' : 'b.png' })]))
    const voices: Voices = Object.fromEntries(beats.map((b) => [b.id, spoken(b.narration)]))
    expect(scenesToRemake(video(beats, pictures, voices))).toEqual([])
    delete pictures.b2
    const holed = video(beats, pictures, voices)
    expect(scenesToRemake(holed).map((s) => s.beatId)).toEqual(['b1', 'b2', 'b3'])
    expect(assetTargets(holed).map((b) => b.id)).toEqual(['b1'])
  })

  it('leaves a project made before one-picture-per-sentence alone', () => {
    const beats = sentence('s1', 'b1', 'b2').map((b, i) => ({
      ...b,
      asset: { query: i === 0 ? 'Chicken cross section' : 'Paralysis' },
    }))
    const voices: Voices = Object.fromEntries(beats.map((b) => [b.id, spoken(b.narration)]))
    expect(scenesToRemake(video(beats, { b1: drawn('Chicken cross section'), b2: drawn('Paralysis') }, voices))).toEqual([])
  })
})


describe('targetBeatIds', () => {
  function halfMade() {
    const artifacts = finished()
    const beats = artifacts.beats!.body
    beats.beats.push(beat('b2', 'Second line.', 'Second'))
    artifacts.beats = envelope('beats', beats, artifacts.beats!.inputs, 2)
    return artifacts
  }

  it('names the scenes a whole-stage run is going to make', () => {
    const running = stage(halfMade(), 'beats', ['assets'])
    expect(running.targetBeatIds).toEqual(['b2'])
  })

  it('names the scene that was asked for, finished or not', () => {
    const scenes = stageStatus({
      artifacts: finished(),
      running: ['assets'],
      targetBeatIds: ['b1'],
    }).stages.find((s) => s.kind === 'beats')!
    expect(scenes.state).toBe('running')
    expect(scenes.targetBeatIds).toEqual(['b1'])
  })

  it('says nothing at rest, and nothing on the other stages', () => {
    expect(stage(halfMade(), 'beats').targetBeatIds).toBeUndefined()
    expect(stage(finished(), 'render', ['render']).targetBeatIds).toBeUndefined()
    expect(stage(finished(), 'beats', ['beats']).targetBeatIds).toBeUndefined()
  })
})
