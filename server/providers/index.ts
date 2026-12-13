import type {
  AssetWay,
  Beat,
  BeatAudio,
  Format,
  ImagePick,
  ObjectKind,
  ProviderStatus,
  Voice,
  VideoJobPhase,
  VideoOptions,
  VoiceSetting,
  WordTiming,
} from '../../shared/types'
import type { ReferenceNote } from '../../shared/references'
import type { ImageRequest } from './image/prompt'

export type { ImageRequest }

/**
 * Every provider has a real implementation and a keyless mock. The server picks
 * the real one when its env key is present and reports the choice in /api/health.
 *
 * File paths handed to a provider are absolute; the provider writes there and
 * echoes the same path back. Callers turn it into a project-relative path.
 */

/** How one beat's picture is obtained: made up by a model, or found on the web. */
export type ImageWay = AssetWay

/**
 * The model's answer for one beat. `en` is English keywords for the same
 * subject: Openverse only understands English, and asking for them costs
 * nothing because they ride along on the single storyboard-wide call.
 */
export interface ImageWayChoice {
  way: ImageWay
  en?: string
  ja?: string
}

/** What the storyboard step is told besides the script. */
export interface StoryboardOptions {
  /** The narrator's reading speed; sizes one beat in characters. */
  speed?: number
  format?: Format
  references?: ReferenceNote[]
}

/** One line a first-time viewer says should be fixed: where, what, and why it lost them. */
interface ReaderFix {
  /** The line's number in the narration it was given, from 1 (one line is one scene once split). */
  sentence: number
  /** What does not come across. */
  what: string
  /** Why it does not come across. */
  why: string
}

/** What a first-time viewer made of a script: `ask_reader`. */
export interface ReaderAnswer {
  /** What they think the video is about, in one sentence. */
  topic: string
  /**
   * The concrete things to fix, and nothing else. Empty means there is
   * nothing worth changing: the writer leaves the script alone.
   */
  fixes: ReaderFix[]
  /**
   * Impressions that are not grounds for a fix: taste, what the pictures can
   * carry, vague unease. Shown to the user, never used as a reason to rewrite.
   */
  unclear: string[]
}

export interface LlmProvider {
  rewriteSentence?(prompt: string, signal?: AbortSignal): Promise<string>
  name: 'openrouter' | 'cli' | 'mock'
  storyboard(script: string, signal?: AbortSignal, options?: StoryboardOptions): Promise<Beat[]>
  /**
   * Hands the narration, and nothing else, to a reader who has never heard of
   * the video: what they think it is about, and what lost them.
   */
  askReader(script: string, signal?: AbortSignal): Promise<ReaderAnswer>
  /**
   * Optional. Decides, in one call for every beat at once, whether a picture
   * should be generated or searched for. Providers that cannot answer (the
   * mock) leave it out and the caller generates everything.
   */
  imageWays?(
    items: { id: string; query: string }[],
    signal?: AbortSignal,
    options?: { theme?: string; facts?: number },
  ): Promise<Record<string, ImageWayChoice>>
  /**
   * Optional. Draws a 2D / 3D object from one sentence, `count` different takes in one call.
   * Returns the takes as the model wrote them: the caller checks and fits each one and drops what can not be read.
   */
  drawObjects?(kind: ObjectKind, prompt: string, count: number, signal?: AbortSignal): Promise<unknown[]>
}

export interface TtsProvider {
  name: 'openrouter' | 'mock'
  /**
   * The extension of the file `synthesize` writes. Both providers write the
   * compressed voice (`mp3`) now: a `.wav` from the mock would make every new
   * work look like one from before the voice tidy-up and start the tidy-up on each open.
   * Callers name their files from it, so a provider change never leaves a
   * `.wav` holding MP3 bytes.
   */
  ext: 'mp3' | 'wav'
  /** `costUsd` is what the voice cost, when the provider can tell; it is counted, not stored with the beat. */
  synthesize(text: string, voice: VoiceSetting, outFile: string): Promise<SynthesizedAudio>
  voices(): Promise<Voice[]>
  /**
   * Optional. The voice with the model and the voice id this provider would read `text` with written into
   * it, so the work keeps one speaker however the settings move later (`tools/audio.ts` `pinVoice`). Null
   * when it cannot tell yet (the model list cannot be read): nothing is written, and the next narration
   * tries again. The mock has one model and one tone per id, and leaves it out.
   */
  pin?(voice: VoiceSetting, text: string): Promise<VoiceSetting | null>
}

export interface AsrProvider {
  name: 'openrouter'
  words(audioFile: string, hintText?: string): Promise<WordTiming[]>
}

/** A voice as the provider made it: what the beat keeps, and what it cost. */
export type SynthesizedAudio = BeatAudio & { costUsd?: number }

export interface ImageProvider {
  name: 'openrouter' | 'mock'
  /**
   * Draws one scene's picture. The model id is reported back because the
   * provider is the only one that knows it (it may come from a per-user
   * setting), and `llm.jsonl` records which model drew each picture.
   */
  generate(req: ImageRequest, outFile: string): Promise<{ model: string; costUsd?: number }>
}

/** What to make. `image` is the first frame: a project file, or a public https URL. */
export interface VideoRequest {
  prompt: string
  durationSec: number
  image?: { file: string } | { url: string }
  format?: Format
}

export interface VideoControl {
  /** Stops waiting and lets go of the job. Nothing on the provider's side is cancelled (there is nothing to call). */
  signal?: AbortSignal
  /** Called as the work moves along; `providerJobId` arrives with the first call after the job was accepted. */
  onProgress?: (progress: { phase: VideoJobPhase; providerJobId?: string }) => void
  /** Pick up a job that was accepted before the server restarted, instead of submitting again. */
  resumeJobId?: string
  /** When the job began (epoch ms), so a resumed job keeps the clock it already spent. */
  startedAt?: number
  /** The model the job was started with, kept even if Settings changes before it finishes. */
  model?: string
}

export interface VideoResult {
  model: string
  /** USD, as reported by the provider. */
  costUsd?: number
  /** Length actually asked for, after rounding to what the model can do. */
  durationSec: number
  seconds: number
  providerJobId?: string
}

export interface VideoProvider {
  name: 'openrouter' | 'mock'
  /** What the form can offer, and roughly what it costs. Never spends anything. */
  options(format?: Format): Promise<VideoOptions>
  /** Makes one clip and writes it to `outFile` as an mp4 in the work's format (720×1280 for 9:16). Takes minutes with a real model. */
  generate(req: VideoRequest, outFile: string, ctl?: VideoControl): Promise<VideoResult>
}

export interface BrowseProvider {
  name: 'web-search' | 'agent-browser'
  /** false when this way of finding pictures cannot run here. */
  available(): Promise<boolean>
  fetchImage(
    query: string,
    outFile: string,
    opts?: { en?: string; ja?: string; format?: Format; theme?: string },
  ): Promise<{ credit: string; pick?: ImagePick }>
}

export { getLlm } from './llm/index'
export { getTts } from './tts/index'
export { getAsr } from './asr/index'
export { getImage } from './image/index'
export { getVideo } from './video/index'
export { getBrowse } from './browse/index'

import { llmName } from './llm/index'
import { getTts } from './tts/index'
import { getAsr } from './asr/index'
import { getImage } from './image/index'
import { getVideo, videoBlock } from './video/index'
import { getBrowse } from './browse/index'
import { getResearch } from './research/index'
import { agentStatus } from '../local-agent/bridge'

export async function providerStatus(): Promise<ProviderStatus> {
  const asr = getAsr()
  return {
    llm: llmName(),
    tts: getTts().name,
    asr: asr ? 'openrouter' : 'none',
    image: getImage().name,
    video: videoBlock() ? 'none' : getVideo().name,
    research: getResearch().name,
    browse: await getBrowse().available(),
    agent: agentStatus(),
  }
}
