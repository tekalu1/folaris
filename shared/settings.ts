import type { ObjectWay } from './types'

/** Every model runs through OpenRouter. */
export interface ModelSettings {
  scriptModel?: string
  textModel: string
  imageModel: string
  videoModel?: string
  /**
   * The research model: an OpenRouter model that lists `tools` (so Web search can run). It does not follow the
   * text model. Omitted only while the saved choice has to be made again (`SettingsView.researchNeedsReselect`).
   */
  researchModel?: string
  /**
   * OpenRouter speech model that reads the narration. Missing means the
   * default speech model (the mock without an OpenRouter key).
   */
  ttsModel?: string
  /** OpenRouter audio model that makes background music. Missing means the default music model. */
  musicModel?: string
}

/**
 * The one condition for choosing a research model, used by the screen (what to offer), by the server (what to
 * accept) and when a saved choice is carried over: the model's `supported_parameters` in OpenRouter's list names
 * `tools`. `true` / `false` when the list says so; `undefined` when it says nothing (the model is not in the list,
 * or the list has no parameters) — callers decide what to do with "unknown" (saving does not refuse it; a run does
 * not guess either).
 */
export function supportsTools(supportedParameters: unknown): boolean | undefined {
  if (!Array.isArray(supportedParameters)) return undefined
  return supportedParameters.includes('tools')
}

/** Accept the ID copied from OpenRouter, or its model page URL. */
export function normalizeModelId(input: string, kind: 'text' | 'image' | 'video' | 'tts' | 'music'): string {
  let id = input.trim().replace(/[​-‍﻿]/g, '')
  if (/^https?:\/\//i.test(id)) {
    try {
      const url = new URL(id)
      if (url.hostname === 'openrouter.ai' || url.hostname === 'www.openrouter.ai') {
        id = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/g, '').replace(/^models\//, '')
      }
    } catch { /* The validator will explain an invalid ID. */ }
  }
  if (id.startsWith('openrouter/') && id.slice('openrouter/'.length).includes('/')) id = id.slice('openrouter/'.length)
  return kind === 'text' ? id.replace(/:online(?=:|$)/g, '') : id
}

export function validModelId(id: string): boolean {
  if (id.length > 180) return false
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]*\/[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(id)
}

export function plainModelId(id: string): boolean {
  return id.length > 0 && id.length <= 180 && !/\s/.test(id) && !/[\u0000-\u001f\u007f]/.test(id)
}

/** Speech model ids of the retired direct voice route; saved settings naming one fall back to the default. */
export function isLegacyTtsModel(id: string): boolean {
  return /(^|\/)sonic(?:-|$)/i.test(id)
}

export const DEFAULT_TEXT_MODEL = 'anthropic/claude-sonnet-5'
export const DEFAULT_IMAGE_MODEL = 'meta/muse-image'
export const DEFAULT_RESEARCH_TIMEOUT_MS = 600_000
/**
 * ElevenLabs Flash v2.5 keeps one speaker through every scene of an English video. Fish Audio S2.1 Pro, the
 * default before, is sent a Japanese reference voice (`DEFAULT_FISH_VOICE_ID`) and, reading English, sometimes
 * comes back as another person: measured 2026-12-13 with a speaker-embedding model on a finished short, one
 * scene of eight was another speaker, and the same sentence came back as another speaker on 4 of 6 retakes,
 * while ElevenLabs' `george` held on every take.
 */
export const DEFAULT_TTS_MODEL = 'elevenlabs/eleven-flash-v2.5'
/** The voice an English narration is read in when the model offers it and nobody chose another. */
export const DEFAULT_TTS_VOICE = 'george'
/**
 * Fish Audio names no voices on OpenRouter (`voice` is `unknown` in the speech-models API), and a request without
 * one gets a different speaker every time — so each scene of a video sounded like another person. `voice` is
 * passed to Fish as its `reference_id`, a 32-character id from https://fish.audio (checked 2026-12-06 against
 * https://openrouter.ai/docs/guides/overview/multimodal/tts and https://docs.fish.audio/developer-guide/core-features/text-to-speech).
 *
 * The first one is the standard voice. To change it, change `DEFAULT_FISH_VOICE_ID` to another id (or set the
 * server's `OPENROUTER_TTS_VOICE` — no deploy of code needed). A project can still keep a voice of its own
 * (`VoiceSetting.voiceId`) when that is a Fish reference_id.
 */
const FISH_VOICES = [
  { id: '297a6fd278df47c3b9da9bfdf55ac89a', name: 'Satoru (male, calm narration)' },
  { id: '5da7f24e9e274f91b2b677669c818ce9', name: 'Shiori (female, gentle narration)' },
  { id: '5161d41404314212af1254556477c17d', name: 'Energetic female (bright, popular)' },
  { id: '6daf5fa1876149899323e17f07245d2f', name: 'Life journey (male, low and deep)' },
]
export const DEFAULT_FISH_VOICE_ID = FISH_VOICES[0].id
/** What a Fish Audio voice id looks like (a `reference_id`). */
export function isFishReferenceId(id: string): boolean {
  return /^[0-9a-f]{32}$/i.test(id)
}
export const DEFAULT_MUSIC_MODEL = 'google/lyria-3-clip-preview'
export const MUSIC_MODELS = [
  { id: DEFAULT_MUSIC_MODEL, name: 'Lyria 3 Clip (30 seconds)' },
  { id: 'google/lyria-3-pro-preview', name: 'Lyria 3 Pro (full length)' },
]



export type ModelRole = 'text' | 'research' | 'script' | 'image' | 'video' | 'tts' | 'music'
export const MODEL_ROLES: ModelRole[] = ['text', 'research', 'script', 'image', 'video', 'tts', 'music']


export const OPENROUTER_ONLY_ROLES: ModelRole[] = ['research', 'image', 'video', 'tts', 'music']

export type ConnectionKind = 'openrouter' | 'openai'

export const OPENROUTER_ENV_CONNECTION_ID = 'or-env'

type ConnectionStatus = 'unknown' | 'ok' | 'invalid'


export interface RoleChoice {
  connectionId: string
  model: string
}

export interface PairPrice {
  input?: number
  output?: number
}

export interface ObjectWaySettings {
  object2d: ObjectWay
  object3d: ObjectWay
}





export interface SavedConnection {
  id: string
  name: string
  kind: ConnectionKind
  baseUrl: string
  keyEnc: string
  keyTail: string
  createdAt: number
  updatedAt: number
  lastStatus: ConnectionStatus
}

export interface EnvOverride {
  keyEnc: string
  keyTail: string
  baseUrl?: string
  updatedAt: number
}

export interface ModelSettingsV2 {
  version: 2
  connections: SavedConnection[]
  envOverride?: EnvOverride
  envStatus?: ConnectionStatus
  envStatusAt?: number
  roles: Partial<Record<ModelRole, RoleChoice>>
  prices: Record<string, Record<string, PairPrice>>
  objects?: Partial<ObjectWaySettings>
}

export function resolvedConnectionId(roles: Partial<Record<ModelRole, RoleChoice>>, role: ModelRole): string {
  const own = roles[role]
  if (own) return own.connectionId
  if (role === 'script') return resolvedConnectionId(roles, 'text')
  return OPENROUTER_ENV_CONNECTION_ID
}


