import fs from 'node:fs/promises'
import path from 'node:path'
import {
  DEFAULT_IMAGE_MODEL, DEFAULT_MUSIC_MODEL, DEFAULT_TEXT_MODEL, DEFAULT_TTS_MODEL,
  MODEL_ROLES, OPENROUTER_ONLY_ROLES, OPENROUTER_ENV_CONNECTION_ID,
  isLegacyTtsModel, normalizeModelId, plainModelId, resolvedConnectionId, validModelId,
  type ConnectionKind, type EnvOverride, type ModelRole, type ModelSettings,
  type ModelSettingsV2, type ObjectWaySettings, type PairPrice, type RoleChoice, type SavedConnection,
} from '../shared/settings'
import { DATA_DIR } from './lib/paths'
import { writeAtomic } from './lib/atomic-write'
import { AppError } from './lib/errors'
import { openSecret, settingsSecretKey, keyTail } from './lib/secret-box'

const file = path.join(DATA_DIR, 'model-settings.json')
let saved: ModelSettingsV2 | undefined
let loading: Promise<void> | undefined
/** The saved file named a research connection that research cannot use (OpenAI-compatible): it was dropped on load, and must not be replaced behind the user's back. */
let researchChoiceDropped = false
let changing = false


const OPENROUTER_ID = 'Use provider/model or a valid OpenRouter ID.'


function envTextModel(): string {
  return process.env.AGENT_MODEL?.trim() || process.env.LLM_RESEARCH_MODEL?.trim().replace(/:online$/, '') || DEFAULT_TEXT_MODEL
}
function envImageModel(): string {
  return process.env.OPENROUTER_IMAGE_MODEL?.trim() || DEFAULT_IMAGE_MODEL
}
function emptyV2(): ModelSettingsV2 {
  return { version: 2, connections: [], roles: {}, prices: {} }
}

function fromLegacy(flat: ModelSettings): ModelSettingsV2 {
  const roles: Partial<Record<ModelRole, RoleChoice>> = {}
  if (flat.textModel) roles.text = { connectionId: OPENROUTER_ENV_CONNECTION_ID, model: flat.textModel }
  if (flat.imageModel) roles.image = { connectionId: OPENROUTER_ENV_CONNECTION_ID, model: flat.imageModel }
  const extras = [['script', flat.scriptModel], ['video', flat.videoModel], ['research', flat.researchModel], ['tts', flat.ttsModel], ['music', flat.musicModel]] as const
  for (const [role, model] of extras) {
    if (model) roles[role] = { connectionId: OPENROUTER_ENV_CONNECTION_ID, model }
  }
  return { version: 2, connections: [], roles, prices: {} }
}

function validate(input: unknown): ModelSettings {
  const value = input as Partial<ModelSettings> | null
  if (typeof value?.textModel !== 'string' || typeof value?.imageModel !== 'string') throw new AppError('bad_model', 'Enter text and image model IDs.')
  // A file saved while Cerebras could still be chosen carries `textProvider` / `scriptProvider`. Both are ignored: every model is on OpenRouter now.
  const textModel = normalizeModelId(value.textModel, 'text')
  const imageModel = normalizeModelId(value.imageModel, 'image')
  if (!validModelId(textModel)) throw new AppError('bad_model', OPENROUTER_ID)
  if (!validModelId(imageModel)) throw new AppError('bad_model', OPENROUTER_ID)
  const script: Partial<ModelSettings> = {}
  if (value.scriptModel != null && typeof value.scriptModel !== 'string') throw new AppError('bad_model', 'Enter script model ID as text.')
  if (value.scriptModel?.trim()) {
    const sm = normalizeModelId(value.scriptModel, 'text')
    if (!validModelId(sm)) throw new AppError('bad_model', 'Check script model ID.')
    script.scriptModel = sm
  }
  // Empty means "not chosen": no clip can be made (the button is disabled). Nothing paid until a model is named.
  if (value.videoModel != null && typeof value.videoModel !== 'string') throw new AppError('bad_model', 'Enter video model ID as text.')
  const videoModel = normalizeModelId(value.videoModel ?? '', 'video')
  if (videoModel && !validModelId(videoModel)) throw new AppError('bad_model', `Video ${OPENROUTER_ID}`)
  if (videoModel) script.videoModel = videoModel
  if (value.researchModel != null && typeof value.researchModel !== 'string') throw new AppError('bad_model', 'Enter research model ID.')
  // Voice and music are optional: absent keeps the default model.
  const audio: Partial<ModelSettings> = {}
  for (const [field, kind, label] of [['ttsModel', 'tts', 'Speech'], ['musicModel', 'music', 'Music']] as const) {
    const raw = value[field]
    if (raw != null && typeof raw !== 'string') throw new AppError('bad_model', `${label} model ID must be text.`)
    const id = normalizeModelId(raw ?? '', kind)
    if (!id) continue
    if (kind === 'tts' && isLegacyTtsModel(id)) continue
    if (!validModelId(id)) throw new AppError('bad_model', `${label} of ${OPENROUTER_ID}`)
    audio[field] = id
  }
  const researchModel = normalizeModelId(value.researchModel ?? '', 'text')
  if (!researchModel) return { textModel, imageModel, ...script, ...audio }
  if (!validModelId(researchModel)) throw new AppError('bad_model', `Research ${OPENROUTER_ID}`)
  return { textModel, imageModel, researchModel, ...script, ...audio }
}

function sanitizeConnection(raw: unknown): SavedConnection | undefined {
  const value = raw as Partial<SavedConnection> | null
  if (typeof value !== 'object' || value === null) return undefined
  if (typeof value.id !== 'string' || !value.id || value.id === OPENROUTER_ENV_CONNECTION_ID) return undefined
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.trim().length > 80) return undefined
  if (value.kind !== 'openrouter' && value.kind !== 'openai') return undefined
  if (typeof value.baseUrl !== 'string' || !value.baseUrl.startsWith('https://')) return undefined
  if (typeof value.keyEnc !== 'string' || !value.keyEnc.startsWith('v1:')) return undefined
  if (typeof value.keyTail !== 'string' || value.keyTail.length > 8) return undefined
  if (typeof value.createdAt !== 'number' || typeof value.updatedAt !== 'number') return undefined
  if (value.lastStatus !== 'unknown' && value.lastStatus !== 'ok' && value.lastStatus !== 'invalid') return undefined
  return { id: value.id, name: value.name.trim(), kind: value.kind, baseUrl: value.baseUrl, keyEnc: value.keyEnc, keyTail: value.keyTail, createdAt: value.createdAt, updatedAt: value.updatedAt, lastStatus: value.lastStatus }
}

function sanitizeV2(parsed: unknown): ModelSettingsV2 | undefined {
  const value = parsed as Partial<ModelSettingsV2> | null
  if (typeof value !== 'object' || value === null || value.version !== 2) return undefined
  const connections: SavedConnection[] = []
  if (value.connections !== undefined) {
    if (!Array.isArray(value.connections)) console.error('[settings] Ignoring malformed connections.')
    else for (const raw of value.connections) {
      const conn = sanitizeConnection(raw)
      if (conn && !connections.some(c => c.id === conn.id)) connections.push(conn)
      else console.error('[settings] Ignoring invalid or duplicate connections.')
    }
  }
  const roles: Partial<Record<ModelRole, RoleChoice>> = {}
  if (value.roles !== undefined) {
    if (typeof value.roles !== 'object' || value.roles === null || Array.isArray(value.roles)) console.error('[settings] Ignoring malformed roles.')
    else for (const role of MODEL_ROLES) {
      const choice = value.roles[role] as Partial<RoleChoice> | null | undefined
      if (choice == null || typeof choice !== 'object') continue
      const isEnv = choice.connectionId === OPENROUTER_ENV_CONNECTION_ID
      const conn = isEnv ? undefined : connections.find(c => c.id === choice.connectionId)
      const kind: ConnectionKind | undefined = isEnv ? 'openrouter' : conn?.kind
      if (typeof choice.connectionId !== 'string' || !kind) {
        console.error(`[settings] Role ${role} ignored because connection is missing.`)
        continue
      }
      if (OPENROUTER_ONLY_ROLES.includes(role) && kind !== 'openrouter') {
        console.error(`[settings] Role ${role} supports only OpenRouter in this version.`)
        if (role === 'research') researchChoiceDropped = true
        continue
      }
      if (typeof choice.model !== 'string' || !(kind === 'openrouter' ? validModelId(choice.model) : plainModelId(choice.model))) {
        console.error(`[settings] Role ${role} ignored because model ID is invalid.`)
        continue
      }
      roles[role] = { connectionId: choice.connectionId, model: choice.model }
    }
  }
  const prices: Record<string, Record<string, PairPrice>> = {}
  if (value.prices !== undefined) {
    if (typeof value.prices !== 'object' || value.prices === null || Array.isArray(value.prices)) console.error('[settings] Ignoring invalid pricing.')
    else for (const [connId, models] of Object.entries(value.prices)) {
      if (!connections.some(c => c.id === connId)) continue
      if (typeof models !== 'object' || models === null) continue
      const entry: Record<string, PairPrice> = {}
      for (const [model, pair] of Object.entries(models)) {
        if (!plainModelId(model) || typeof pair !== 'object' || pair === null) continue
        const price: PairPrice = {}
        for (const side of ['input', 'output'] as const) {
          const n = (pair as Record<string, unknown>)[side]
          if (typeof n === 'number' && Number.isFinite(n) && n >= 0) price[side] = n
        }
        entry[model] = price
      }
      prices[connId] = entry
    }
  }
  let envOverride: EnvOverride | undefined
  const rawOverride = value.envOverride
  if (rawOverride !== undefined && rawOverride !== null) {
    if (typeof rawOverride !== 'object' || typeof rawOverride.keyEnc !== 'string' || !rawOverride.keyEnc.startsWith('v1:') ||
      typeof rawOverride.keyTail !== 'string' || rawOverride.keyTail.length > 8 || typeof rawOverride.updatedAt !== 'number') {
      console.error('[settings] Environment OpenRouter connection unavailable.')
    } else {
      envOverride = { keyEnc: rawOverride.keyEnc, keyTail: rawOverride.keyTail, updatedAt: rawOverride.updatedAt }
      if (typeof rawOverride.baseUrl === 'string' && rawOverride.baseUrl.startsWith('https://')) envOverride.baseUrl = rawOverride.baseUrl.replace(/\/+$/, '')
    }
  }
  const envStatus = value.envStatus === 'ok' || value.envStatus === 'invalid' ? value.envStatus : undefined
  const objects: Partial<ObjectWaySettings> = {}
  const rawObjects = value.objects as Partial<ObjectWaySettings> | undefined
  if (rawObjects && typeof rawObjects === 'object') {
    if (rawObjects.object2d === 'llm' || rawObjects.object2d === 'quiverai') objects.object2d = rawObjects.object2d
    if (rawObjects.object3d === 'llm' || rawObjects.object3d === 'tripo') objects.object3d = rawObjects.object3d
  }
  return { version: 2, connections, envOverride, envStatus, envStatusAt: envStatus && typeof value.envStatusAt === 'number' ? value.envStatusAt : undefined, roles, prices, objects }
}

function adopt(parsed: unknown): void {
  researchChoiceDropped = false
  const v2 = sanitizeV2(parsed)
  if (v2) { saved = v2; return }
  const value = parsed as { textProvider?: unknown; scriptProvider?: unknown } | null
  try {
    saved = fromLegacy(validate(parsed))
  } catch (err) {
    if (value?.textProvider !== 'cerebras' && value?.scriptProvider !== 'cerebras') throw err
    // eslint-disable-next-line no-console
    console.error('[settings] Ignoring Cerebras settings. Select OpenRouter models again.')
  }
}

async function carryOverResearch(): Promise<void> {
  const current = saved
  if (!current || current.roles.research || researchChoiceDropped || !current.roles.text) return
  const text = resolveRole(current, 'text')
  if (text.connection.kind !== 'openrouter') return
  let supported: boolean | undefined
  try {
    const { modelSupportsTools } = await import('./providers/openrouter-models')
    supported = await modelSupportsTools(text.model, text.connection.baseUrl)
  } catch { supported = undefined }
  if (supported === false || saved !== current) return
  const next: ModelSettingsV2 = { ...current, roles: { ...current.roles, research: { connectionId: text.connection.id, model: text.model } } }
  try { await persist(next) } catch (err) {
    console.error(`[settings] Research model migration failed${String((err as Error)?.message ?? err)}`)
  }
  saved = next
}

export function loadSettings(): Promise<void> {

  return loading ??= fs.readFile(file, 'utf8').then(async text => { adopt(JSON.parse(text)); await carryOverResearch() }).catch(err => {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') { loading = undefined; throw err }
  })
}


async function persist(next: ModelSettingsV2): Promise<void> {
  await writeAtomic(file, JSON.stringify(next, null, 2) + '\n')
}


export function modelOverrides(): ModelSettings | undefined {
  if (!saved || Object.keys(saved.roles).length === 0) return undefined
  const roles = saved.roles
  const flat: ModelSettings = {
    textModel: roles.text?.model ?? envTextModel(),
    imageModel: roles.image?.model ?? envImageModel(),
  }
  if (roles.script?.model) flat.scriptModel = roles.script.model
  if (roles.video?.model) flat.videoModel = roles.video.model
  if (roles.research?.model) flat.researchModel = roles.research.model
  if (roles.tts?.model) flat.ttsModel = roles.tts.model
  if (roles.music?.model) flat.musicModel = roles.music.model
  return flat
}
function modelSettings(): ModelSettings {
  const video = process.env.OPENROUTER_VIDEO_MODEL?.trim()
  const models = modelOverrides() ?? { textModel: envTextModel(), imageModel: envImageModel() }
  // Settings saved before video could be chosen name none; the env var fills the gap.
  return video && !models.videoModel ? { ...models, videoModel: video } : models
}
/**
 * The model that makes clips, or undefined when none is named — then no clip is
 * made at all. A model saved from Settings wins over the env var.
 */
export function videoModelId(): string | undefined {
  return modelSettings().videoModel || undefined
}


export interface EnvConnection { baseUrl: string; key: string | undefined; keyTail: string }
export function envConnection(): EnvConnection {
  const override = saved?.envOverride
  const baseUrl = (override?.baseUrl || process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '')
  if (override) {
    const secret = settingsSecretKey()
    const key = secret ? openSecret(override.keyEnc, secret) : undefined
    return { baseUrl, key, keyTail: key ? keyTail(key) : override.keyTail }
  }
  const key = process.env.OPENROUTER_API_KEY || undefined
  return { baseUrl, key, keyTail: key ? keyTail(key) : '' }
}

interface ResolvedConnection { id: string; name: string; kind: ConnectionKind; baseUrl: string; key: string | undefined }
export interface RoleSelection { connection: ResolvedConnection; model: string }

function defaultModelFor(role: ModelRole): string {
  switch (role) {
    case 'text': case 'script': case 'research': return envTextModel()
    case 'image': return envImageModel()
    case 'video': return process.env.OPENROUTER_VIDEO_MODEL?.trim() || ''
    case 'tts': return process.env.OPENROUTER_TTS_MODEL?.trim() || DEFAULT_TTS_MODEL
    case 'music': return process.env.OPENROUTER_MUSIC_MODEL?.trim() || DEFAULT_MUSIC_MODEL
  }
}

function resolveRole(v2: ModelSettingsV2, role: ModelRole): RoleSelection {
  // Only the reader (script) follows the text row. Research has a choice of its own (see `researchNeedsReselect`).
  const choice = v2.roles[role] ?? (role === 'script' ? v2.roles.text : undefined)
  const connectionId = resolvedConnectionId(v2.roles, role)
  const env = envConnection()
  const savedConn = connectionId === OPENROUTER_ENV_CONNECTION_ID ? undefined : v2.connections.find(c => c.id === connectionId)
  const secret = settingsSecretKey()
  const connection: ResolvedConnection = savedConn
    ? { id: savedConn.id, name: savedConn.name, kind: savedConn.kind, baseUrl: savedConn.baseUrl, key: savedConn.keyEnc && secret ? openSecret(savedConn.keyEnc, secret) : undefined }
    : { id: OPENROUTER_ENV_CONNECTION_ID, name: 'OpenRouter', kind: 'openrouter', baseUrl: env.baseUrl, key: env.key }
  return { connection, model: choice?.model ?? defaultModelFor(role) }
}

export function roleSelection(role: ModelRole): RoleSelection {
  return resolveRole(saved ?? emptyV2(), role)
}

export function researchNeedsReselect(): boolean {
  return !!saved && !saved.roles.research && !!saved.roles.text
}



export function savedRoles(): Partial<Record<ModelRole, RoleChoice>> {
  return { ...(saved ?? emptyV2()).roles }
}


export function assertSettingsReady(): void {
  if (changing) throw new AppError('settings_busy', 'Saving settings. Try again shortly.', 409)
}



export function objectWays(): ObjectWaySettings {
  const savedObjects = (saved ?? emptyV2()).objects ?? {}
  return { object2d: savedObjects.object2d ?? 'quiverai', object3d: savedObjects.object3d ?? 'tripo' }
}



