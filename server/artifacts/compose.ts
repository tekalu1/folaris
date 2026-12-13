import { countOf } from '../../video/count-layout'
import { pageOf } from '../../video/page-layout'
import { staged } from '../../video/stage'
import type { ArtifactSet, Beat, BeatSpec, Track } from '../../shared/types'
import { lastClipEndSec } from '../../shared/clips'
import { timelineOf } from '../../shared/tracks'
import { DIRECTION_MAX, holdOf } from '../../shared/length'
import { MOTION } from '../../shared/style'
import { assetPlan } from '../../shared/pictures'
import { savedSceneMotion, sceneKeysOf } from '../../shared/scenes'
import { normalizeBeat, newBeatId, splitCaptionLines, voiceFor } from '../lib/beats'

/**
 * Puts the three artifacts that describe one video back together into the
 * `Beat[]` the preview and export already read.
 *
 * Nothing is decided here: the instruction comes from beats.json, the picture
 * from assets.json, the voice from audio.json, and `normalizeBeat` recomputes
 * the on-screen length exactly as it did in v1. A picture or a voice that is
 * missing simply is not attached — the composition draws a placeholder.
 */
export function composeBeats(artifacts: ArtifactSet): Beat[] {
  const specs = artifacts.beats?.body.beats ?? []
  const assets = artifacts.assets?.body.items ?? {}
  const audio = artifacts.audio?.body.items ?? {}
  const voice = artifacts.brief?.body.voice ?? { provider: 'mock' as const, speed: 1 }

  return staged(specs.map((spec) => {
    const asset = assets[spec.id]
    const cue = artifacts.assets?.body.bgm?.[spec.id]
    const track = cue ? artifacts.assets?.body.music?.[cue.trackId] : undefined
    const beat = normalizeBeat(
      {
        id: spec.id,
        bgm: cue === null ? null : track && cue ? { track, gainDb: cue.gainDb, fadeIn: cue.fadeIn, fadeOut: cue.fadeOut, duck: cue.duck } : undefined,
        kind: spec.kind,
        narration: spec.narration,
        caption: spec.caption,
        holdSec: spec.holdSec,
        voiceId: spec.voiceId,
        voiceGainDb: spec.voiceGainDb,
        direction: spec.direction,
        asset:
          asset && asset.status === 'ready'
            ? {
                query: spec.asset.query,
                source: asset.source,
                file: asset.file,
                credit: asset.credit,
                unverified: asset.unverified,
                mediaType: asset.mediaType, sourceUrl: asset.sourceUrl,
                status: 'ready',
              }
            : {
                query: spec.asset.query,
                source: 'none',
                status: asset ? 'error' : 'missing',
                error: asset?.error,
              },
        audio: audio[spec.id],
        transitionOut: spec.transitionOut,
      },
      voiceFor(voice, spec),
    )
    // A cited page carries how to draw it (`video/page-layout.ts`). `normalizeBeat` keeps only the fields it
    // knows, so the page goes back on afterwards, and only while the picture is still that page.
    const page = asset?.status === 'ready' ? pageOf(asset) : undefined
    // The "1 request" scene (`video/count-layout.ts`) goes back on the same way.
    const count = asset?.status === 'ready' && !page ? countOf(asset) : undefined
    const drawn = page && beat.asset?.file === page.file ? { ...beat, asset: { ...beat.asset, page } }
      : count && beat.asset?.file === count.file ? { ...beat, asset: { ...beat.asset, count } } : beat
    return { ...drawn, keys: sceneKeysOf(spec as unknown as Record<string, unknown>, beat.durationSec, beat.transitionOut) }
  }), specs.map(spec => spec.factIds))
}

export function composeTimeline(artifacts: ArtifactSet) {
  const assets = artifacts.assets?.body
  const beats = composeBeats(artifacts)
  const specs = artifacts.beats?.body.beats ?? []
  return {
    timeline: timelineOf(assets, beats),
    sources: new Map(beats.map(({ id, asset, audio }, index) => [id, { spec: specs[index]!, asset, audio }])),
    music: assets?.music ?? {},
  }
}

/** The video's length: the scenes in a row, or up to the end of the last clip of any track, whichever is longer. */
export function videoDurationSec(beats: Beat[], tracks?: readonly Track[]): number {
  const scenes = beats.reduce((total, b) => total + b.durationSec, 0)
  return Math.round(Math.max(scenes, lastClipEndSec(tracks)) * 1000) / 1000
}

/** A beat spec with every default filled in, whatever the caller left out. */
export function normalizeBeatSpec(spec: Partial<BeatSpec>): BeatSpec {
  const kind: BeatSpec['kind'] = spec.kind === 'interstitial' ? 'interstitial' : 'main'
  const narration = kind === 'interstitial' ? '' : String(spec.narration ?? '').trim()
  const caption =
    kind === 'interstitial'
      ? []
      : Array.isArray(spec.caption) && spec.caption.length > 0
        ? spec.caption
        : splitCaptionLines(narration).map((text) => ({ text, color: 'white' as const }))
  const transitionOut: BeatSpec['transitionOut'] = {
    type: spec.transitionOut?.type === 'cut' ? 'cut' : 'punch_zoom',
    frames: spec.transitionOut?.frames ?? MOTION.punchFrames,
  }
  const holdSec = holdOf(spec.holdSec)
  const gain = Number(spec.voiceGainDb)
  const direction = String(spec.direction ?? '').trim().slice(0, DIRECTION_MAX)
  return {
    id: spec.id || newBeatId(),
    kind,
    narration,
    caption,
    asset: { query: String(spec.asset?.query ?? '').trim(), ...assetPlan(spec.asset) },
    sentenceId: spec.sentenceId,
    factIds: spec.factIds ?? [],
    ...(holdSec !== undefined ? { holdSec } : {}),
    ...(spec.voiceId ? { voiceId: spec.voiceId } : {}),
    ...(Number.isFinite(gain) && gain !== 0 ? { voiceGainDb: gain } : {}),
    ...(direction ? { direction } : {}),
    ...savedSceneMotion(spec as unknown as Record<string, unknown>),
    transitionOut,
  }
}
