/**
 * Shared domain types — the single contract between server/, web/ and video/.
 * Keep this file dependency-free (no imports) so every side can consume it.
 *
 * A video is a list of BEATS. One beat = one background image + one caption
 * block + one narration sentence. Everything downstream (TTS, images, render)
 * reads and writes this structure; nothing else is the source of truth.
 */

export type CaptionColor = 'white' | 'yellow' | 'red' | 'orange'

export interface CaptionLine {
  text: string
  color: CaptionColor
}

export type AssetSource = 'none' | 'generated' | 'upload' | 'web' | 'page'
type AssetStatus = 'missing' | 'pending' | 'ready' | 'error'

/** How one picture is obtained: drawn by a model, found on the web, or filmed. */
export type AssetWay = 'generate' | 'web' | 'video' | 'page' | 'count'

export interface AssetPlan {
  way?: AssetWay
  citationId?: string
  en?: string
  ja?: string
  refIds?: string[]
}

interface BeatAsset extends AssetPlan {
  page?: import('../video/page-layout').PageScene
  count?: import('../video/count-layout').CountScene
  /** One sentence of two that show two pages for the same finding: drawn as one picture (`video/versus-layout.ts`). */
  versus?: import('../video/versus-layout').Versus
  /** The opening over the first scene (`video/hook-layout.ts`). */
  hook?: import('../video/hook-layout').Hook
  /** Derived from file bytes for uninterrupted playback of duplicate backgrounds. */
  contentHash?: string
  mediaType?: 'image' | 'video'
  sourceUrl?: string
  /** Short Japanese description of the wanted picture (LLM writes it, user may edit). */
  query: string
  source: AssetSource
  /** Path relative to the project data dir, e.g. `assets/b1.png`. */
  file?: string
  credit?: string
  unverified?: boolean
  status: AssetStatus
  error?: string
}

export interface WordTiming {
  text: string
  /** seconds, relative to the beat's audio start */
  start: number
  end: number
}

export interface BeatAudio {
  /** Path relative to the project data dir, e.g. `audio/b1.wav`. */
  file: string
  durationSec: number
  words?: WordTiming[]
  provider: 'openrouter' | 'mock'
  /** Hash of narration + voice at synthesis time; stale when it differs. */
  hash: string
  said?: string
}

export interface Beat {
  bgm?: { track: MusicTrack; gainDb?: number; fadeIn?: boolean; fadeOut?: boolean; duck?: boolean } | null
  id: string
  kind: 'main' | 'interstitial'
  /** What the narrator says. Captions usually equal this text split into lines. */
  narration: string
  caption: CaptionLine[]
  asset: BeatAsset
  audio?: BeatAudio
  /**
   * Seconds on screen. Source of truth = audio.durationSec + PAD when audio
   * exists; otherwise an estimate from character count (see shared/style.ts).
   */
  durationSec: number
  /** The length chosen in seconds. Without it the scene follows its voice. It is already in `durationSec`. */
  holdSec?: number
  voiceId?: string
  voiceGainDb?: number
  direction?: string
  /** The picture's size by keyframes (`w`, seconds from the scene's start). See shared/scenes.ts. */
  keys?: ClipKeys
  transitionOut: { type: 'punch_zoom' | 'cut'; frames: number }
}

type ProjectStage = 'script' | 'storyboard' | 'video'

export interface VoiceSetting {
  provider: 'openrouter' | 'mock'
  /**
   * The speech model this work's narration is made with. The first narration writes it here, with the voice
   * it chose (`pinVoice`), and every later scene, remake and export asks the same model for the same voice:
   * a change to the app's speech model later never leaves one work read by two people. Choosing another
   * voice in the brief clears it, and the next narration writes the model of that moment.
   */
  model?: string
  voiceId?: string
  /** 1.0 = normal. */
  speed?: number
  gainDb?: number
}

interface RenderState {
  status: 'idle' | 'running' | 'done' | 'error'
  /** 0..1 */
  progress: number
  /** Path relative to the project data dir, e.g. `out/video.mp4`. */
  file?: string
  error?: string
  renderedAt?: string
}

export interface Project {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  /** The pasted script / spec text (source for the storyboard). */
  script: string
  /** What the video is about, when the script was written from a theme. */
  theme?: string
  /** Wanted length of the finished video in seconds (see SCRIPT in style.ts). */
  targetSec?: number
  stage: ProjectStage
  voice: VoiceSetting
  bgm?: { file: string; gainDb: number }
  beats: Beat[]
  render: RenderState
}

/** Props for xinema preview and export. */
export interface VideoProps {
  timeline?: Timeline
  music?: Record<string, MusicTrack>
  totalFrames?: number
  beats: Beat[]
  /** Absolute URL base for project files, e.g. `http://localhost:8787/files/<projectId>`. */
  fileBase: string
  bgm?: { url: string; gainDb: number }
  voiceGainDb?: number
  /**
   * The export's gain for each voice file (dB, by its project path), measured when
   * the export starts, that brings it to `AUDIO.voiceLufs`. Missing = played as recorded.
   */
  voiceLevelDb?: Record<string, number>
  /** Absolute URL of the caption font (so Player and renderer load the same file). */
  fontUrl: string
  /** The timeline's tracks, front first. Missing = the 4 starting tracks. */
  tracks?: Track[]
  /** The work's shape; the canvas size and the export size follow it. Missing = 9:16 (a work from before shapes). */
  format?: Format
}

export interface ProviderStatus {
  storage?: { availableBytes: number | null; usedBytes: number | null }
  llm: 'openrouter' | 'cli' | 'mock'
  tts: 'openrouter' | 'mock'
  asr: 'openrouter' | 'none'
  image: 'openrouter' | 'mock'
  /**
   * Background clips. `none` = no model named or no key: clips cannot be made (there is
   * no stand-in). `mock` only with an explicit `VIDEO_PROVIDER=mock` (tests, the dev stub).
   */
  video: 'openrouter' | 'mock' | 'none'
  /** Web research; `mock` answers with sample sources so the flow still runs. */
  research: 'openrouter' | 'mock'
  /** true when pictures can be searched for on the web at all. */
  browse: boolean
  /** Which bridge is answering the chat, and whether its process is up. */
  agent: AgentStatus
}


export interface AgentStatus { bridge: 'local-mock' }

export interface Voice {
  id: string
  name: string
  description?: string
  language: string
}

/**
 * Server-sent event payloads on GET /api/projects/:id/events: the stage rail
 * moved, or a new version of an artifact landed. In v2 a tool runs to
 * completion inside the turn that called it, so there is no job to report.
 */
export type ProjectEvent =
  | { type: 'status'; status: ProjectStatus }
  | { type: 'artifact'; kind: ArtifactKind; version: number }

/* ======================================================================== v2
 * Artifacts, stages, chat.
 *
 * A project is no longer one project.json: it is one file per artifact kind,
 * each wrapped in the same envelope. The envelope is what makes a stage
 * decidable without asking a model — `inputs` records the hash of every
 * upstream artifact that was read, so "out of date" is a comparison, not a
 * judgement.
 * ====================================================================== */

export type ArtifactKind =
  | 'brief'
  | 'research'
  | 'script'
  | 'beats'
  | 'assets'
  | 'audio'
  | 'render'

/**
 * Every kind, in dependency order — an upstream always comes before what is
 * built on it. Both the staleness pass and the stage rail rely on that order,
 * so the list lives here rather than once per side.
 */
export const ARTIFACT_KINDS: ArtifactKind[] = [
  'brief',
  'research',
  'script',
  'beats',
  'assets',
  'audio',
  'render',
]

/**
 * The stages the screen shows — five, not seven.
 *
 * `assets` and `audio` stay artifacts (their own files, their own envelopes,
 * their own per-beat staleness) but they stopped being stages in v2.1: making
 * the scenes makes their pictures and their voices, so a rail that asked the
 * user to press three buttons for one idea was describing the storage layout
 * rather than the work.
 */
export type StageKind = 'brief' | 'research' | 'script' | 'beats' | 'render'

export const STAGE_KINDS: StageKind[] = ['brief', 'research', 'script', 'beats', 'render']

/** Who produced an artifact. A person editing a panel is `tool: 'manual'`. */
export interface ProducedBy {
  tool: string
  model?: string
  /** ISO timestamp. */
  at: string
  chatId?: string
}

export interface Envelope<K extends ArtifactKind = ArtifactKind, B = unknown> {
  kind: K
  /** 1 and up, per kind. */
  version: number
  /** 'sha256:' + the SHA-256 of the key-sorted JSON of `body`. */
  hash: string
  /** Hash of every upstream artifact read while producing this one. */
  inputs: Partial<Record<ArtifactKind, string>>
  producedBy: ProducedBy
  body: B
}

interface EditorialBrief {
  audience?: string
  angle?: string
  tone?: string
  look?: string
}

export const BRIEF_ASKS = ['theme', 'audience', 'tone', 'look'] as const
export type BriefAsk = (typeof BRIEF_ASKS)[number]

export type PlanMode = 'ask' | 'auto'

export interface Decided {
  item: BriefAsk | 'research' | 'script' | 'refs' | 'make'
  value?: string
  count?: number
  sec?: number
}

export type AttachmentKind = 'image' | 'video' | 'audio' | 'doc' | 'sheet' | 'other'

export interface AttachmentRef {
  id: string
  name: string
  kind: AttachmentKind
  bytes: number
}

export type MarkDoc = 'brief' | 'research' | 'script' | 'reference'

type MarkLayer = 'image' | 'caption'

export type MarkTarget =
  | {
      kind: 'preview'
      beatId: string
      scene: number
      time: number
      layer: MarkLayer
      x: number
      y: number
      w?: number
      h?: number
    }
  | { kind: 'text'; doc: MarkDoc; itemId: string; start: number; end: number; quote: string }
  | { kind: 'row'; doc: MarkDoc; table: string; rowId: string }
  | { kind: 'item'; doc: MarkDoc; itemId: string }
  | { kind: 'source'; sourceId: string }
  | { kind: 'scene'; beatId: string; scene: number }
  | { kind: 'reference'; refId: string }
  | { kind: 'shown'; show: string; item: number }

export interface Mark {
  n: number
  comment: string
  label: string
  target: MarkTarget
}

export type WorkKind = 'studio' | 'short'

export type Format = '9:16' | '16:9' | '1:1' | '4:5'
export const MUSIC_TEMPOS = ['slow', 'normal', 'fast'] as const
export type MusicTempo = (typeof MUSIC_TEMPOS)[number]

export interface BriefMusic {
  mood?: string
  tempo?: MusicTempo
  words?: string
}

export const BRIEF_STYLE_PICKS = ['auto', 'explain', 'story', 'roundup', 'custom'] as const
type BriefStylePick = (typeof BRIEF_STYLE_PICKS)[number]
export const BRIEF_STYLE_CHOSEN = ['explain', 'story', 'roundup'] as const
export type BriefStyleChosen = (typeof BRIEF_STYLE_CHOSEN)[number]
export interface BriefStyle {
  pick: BriefStylePick
  chosen?: BriefStyleChosen
  text?: string
}

export interface BriefBody extends EditorialBrief {
  kind?: WorkKind
  format?: Format
  music?: BriefMusic
  style?: BriefStyle
  theme: string
  attachments?: AttachmentRef[]
  targetSec: number
  voice: VoiceSetting
  title: string
  references?: Reference[]
  referencePlan?: {
    id: string
    status: 'proposed' | 'confirmed' | 'skipped'
    count: number
    conditions: string
    includeStats: boolean
    searched?: boolean
    searchError?: string
  }
  droppedRefs?: string[]
  refsFind?: RefsFind
}

interface RefsFind {
  at: string
  added: number
  tag?: string
}

export interface RefTag {
  name: string
  by: 'user' | 'ai'
}

export type ReferenceSite = 'youtube' | 'design' | 'web'

export interface Reference {
  planId?: string
  metadata?: ReferenceMetadata
  analysis?: ReferenceAnalysis
  corrections?: ReferenceCorrection[]
  reasons?: { text: string; sceneIds: string[] }[]
  policies?: {
    id: string
    sourceSceneIds: string[]
    target: string
    instruction: string
    result?: { used: true; sceneIds: [string, ...string[]] } | { used: false; reason: string }
  }[]
  id: string
  by: 'user' | 'ai'
  kind: 'image' | 'video' | 'url'
  title: string
  url?: string
  site?: ReferenceSite
  host?: string
  preview?: string
  file?: string
  durationSec?: number
  tags?: RefTag[]
  memo?: string
  tag?: string
  at: string
}

export type ReferenceStats = {
  views?: number
  likes?: number
  comments?: number
  recent?: { videoId: string; views?: number }[]
  reactions?: { topic: string; count: number }[]
}

export type ReferenceMetadata =
  | { availability: 'unknown' | 'private' | 'unlisted' }
  | {
      availability: 'public'
      videoId: string
      analysisUrl: string
      durationSec: number
      publishedOn: string
      stats?: ReferenceStats
    }

interface ReferenceRange {
  startSec: number
  endSec: number
}

type ReferenceBox = { x: number; y: number; width: number; height: number } | null

interface ReferenceEstimate extends ReferenceRange {
  continuesPrevious: boolean
  speech: string | null
  captions: { text: string; font: string | null; color: string | null; outline: string | null; box: ReferenceBox }[]
  visuals: {
    kind: 'person' | 'diagram' | 'picture' | 'other'
    description: string
    box: ReferenceBox
    motion: string | null
  }[]
  music: string | null
  soundEffects: string | null
  role: string | null
  development: string | null
}

interface ReferenceCorrection extends ReferenceRange {
  sceneId: Scene['id']
  changes: Partial<Omit<ReferenceEstimate, keyof ReferenceRange | 'continuesPrevious'>>
}

export interface ReferenceAnalysis {
  url?: string
  durationSec: number
  status: 'pending' | 'reading' | 'complete' | 'partial' | 'failed' | 'cancelled'
  error?: string
  remainingSec?: number
  continued?: boolean
  includeStats?: boolean
  scenes: (Scene & ReferenceRange & { estimates: ReferenceEstimate[] })[]
  segments: (ReferenceRange & {
    attempts: number
    remainingSec?: number
    status?: 'pending' | 'reading' | 'complete' | 'failed'
    error?: string
  })[]
}

export interface ResearchSource {
  id: string
  url: string
  title: string
  domain: string
  fetchedAt: string
  excerpt: string
}

/** One line, one fact, with the sources it came from. */
type FactKind = 'surprise' | 'misconception' | 'comparison' | 'episode' | 'everyday' | 'context'

export interface ResearchFact {
  kind?: FactKind
  whyInteresting?: string
  id: string
  text: string
  sourceIds: string[]
  /** The passage of the source the fact was taken from, word for word, when the one who noted it kept it. */
  quote?: string
  unverified?: boolean
  /** Why it was not confirmed, in a sentence. Only with `unverified`. */
  unverifiedReason?: string
}

/** Physical page numbers start at 1. Hashes are lowercase SHA-256 hex. */
export interface DocumentInfo {
  docId: string
  attachmentId: string
  name: string
  hash: string
  pageCount: number
  extractorVersion: string
}

/** Private. Coordinates use fractions of the upright page, origin at top left. */
export interface PageBox { x: number; y: number; width: number; height: number }
export interface DocumentPage {
  docId: string
  page: number
  label?: string
  text: string
  pageHash: string
  status: 'text' | 'blank' | 'scan' | 'failed'
  spans: { start: number; end: number; box: PageBox }[]
}

export interface QuoteCandidate { docId: string; page: number; quote: string }
/** Only the verifier may issue this. UTF-16 offsets in original text, end exclusive. */
export interface Citation extends QuoteCandidate {
  id: string
  verified: true
  start: number
  end: number
  boxes: [PageBox, ...PageBox[]]
  pageHash: string
}

export interface Finding extends ResearchFact {
  sourceIds: [string, string, ...string[]]
  premises: { sourceId: string; supports: string }[]
  reasoning: string
  exceptions: string[]
  unverified: false
}

export interface ReadingRecord {
  timings?: { readMs: number; locateMs: number; checkMs: number }
  version: string // digest of ordered manifest including extractor version
  question: string
  model: string
  promptVersion: string
  startedAt: string
  elapsedMs: number
  inputTokens: number | null // null means not reported
  estimatedTokens?: number
  pages: number
}
export type ReadingState =
  | { status: 'idle' | 'extracting' | 'ready'; version: string }
  | (ReadingRecord & { status: 'reading' | 'verifying'; requests: 1 })
  | (ReadingRecord & { status: 'failed'; detail?: string; requests: 0 | 1; code: 'unreadable' | 'too_large' | 'request_failed' | 'quote_mismatch' | 'stale' | 'timeout' | 'cancelled' | 'bad_output' })
  | (ReadingRecord & { status: 'verified'; requests: 1; successes: 1; reused: boolean })

export interface DocumentEvidence {
  documents: DocumentInfo[]
  reading: Extract<ReadingState, { status: 'verified' }>
  sources: Citation[]
  facts: Finding[]
}

export interface DocumentEntry {
  error?: string
  attachmentId: string
  docId: string
  name: string
  status: 'extracting' | 'ready' | 'failed'
  done: number
  total: number
  info?: DocumentInfo
  estimatedTokens?: number
}

export interface DroppedFinding {
  id: string
  title: string
  claim: string
  reason: 'quote_mismatch' | 'reject'
  detail: string
}

export interface DocumentsView {
  mode: 'fake' | 'real'
  documents: DocumentEntry[]
  pages: number
  estimatedTokens: number
  reading: ReadingState
  evidence?: DocumentEvidence
  dropped: DroppedFinding[]
  stale: boolean
}

export interface ResearchBody {
  /** In document mode use only this verified graph. Never infer verification from legacy fields. */
  evidence?: DocumentEvidence
  /** Unverified requested claims and source limitations, never script facts. */
  warnings?: string[]
  /**
   * What this video means to say and what it has to find out, in a sentence or
   * two, written by the agent before it looks things up (`save_notes`). Absent
   * in a memo made by the research stage alone, and in every older one.
   */
  plan?: string
  queries: string[]
  sources: ResearchSource[]
  facts: ResearchFact[]
}

export interface ScriptSentence {
  rewritten?: true
  id: string
  text: string
  /** ids into `research.facts`; empty when the sentence rests on no fact. */
  factIds: string[]
}

export interface ReferenceUse {
  refId: string
  policyId: string
  instruction: string
  target: string
  sourceSceneIds: string[]
  outcome: { sentenceIds: string[] } | { reason: string } | { removed: true }
}

interface ScriptBody {
  referenceUses?: ReferenceUse[]
  sentences: ScriptSentence[]
}

/**
 * The instruction half of a v1 `Beat`: what to say, what to show on screen and
 * what picture to look for. The picture and the voice themselves are separate
 * artifacts, so nothing here changes when they are (re)made — which is also
 * why `durationSec` is not here: it depends on the audio.
 */
export interface BeatSpec {
  id: string
  kind: 'main' | 'interstitial'
  narration: string
  caption: CaptionLine[]
  asset: { query: string } & AssetPlan
  /** The script sentence this beat came from, when it is known. */
  sentenceId?: string
  factIds?: string[]
  /** The length chosen in seconds; none = follow the voice. A scene with no narration is as long as this says. */
  holdSec?: number
  voiceId?: string
  voiceGainDb?: number
  direction?: string
  /** The picture's size by keyframes (`w`, seconds from the scene's start). Two keys for a new scene (the slow zoom). */
  keys?: ClipKeys
  transitionOut: { type: 'punch_zoom' | 'cut'; frames: number }
}

interface BeatsBody {
  beats: BeatSpec[]
}

/**
 * Why the web handed back *this* picture and not another one.
 *
 * A picture that turns out to be a 1960s poster is only debuggable if the
 * search that found it is still on record: the query actually sent (the plan
 * narrows a Japanese phrase down to one word), where the source ranked it, and
 * how it scored against the others.
 */
export interface ImagePick {
  searched?: string
  step?: number
  rank?: number
  score?: number
  amongst?: number
  from: string
  title?: string
  missed?: string
}

export interface AssetItem {
  page?: import('../video/page-layout').PageScene
  count?: import('../video/count-layout').CountScene
  citationId?: string
  /** Keep a deliberately selected picture when automatic work refreshes other scenes. */
  selectedByUser?: boolean
  mediaType?: 'image' | 'video'
  sourceUrl?: string
  /** Path relative to the project data dir, e.g. `assets/b1.png`. */
  file: string
  source: AssetSource
  credit?: string
  status: 'ready' | 'error'
  error?: string
  /**
   * The query this picture was actually made from. A beat whose query has
   * changed since is the beat-level version of "out of date".
   */
  queryUsed: string
  promptUsed?: string
  lookUsed?: string
  refsUsed?: string
  pick?: ImagePick
  unverified?: boolean
  clipId?: string
}

/**
 * What a timeline track holds. The 2D / 3D objects are drawn by
 * the composition (video/objects.ts), so the preview and the export match.
 */
export const TRACK_KINDS = ['image', 'video', 'text', 'voice', 'sound', 'object2d', 'object3d'] as const
export type TrackKind = (typeof TRACK_KINDS)[number]

/** The track kinds that hold an object drawn over the picture. */
export const OBJECT_KINDS = ['object2d', 'object3d'] as const
export type ObjectKind = (typeof OBJECT_KINDS)[number]
/**
 * One part of a 3D take the AI wrote: a colour and faces (3 or 4 vertex indices each) over
 * `verts` (x,y,z flat), wound outward. `turn` = start angles (x,y,z) then radians per second
 * (x,y,z). This is only the AI's raw answer now: a take is turned into a `model` (a small GLB,
 * shared/parts-glb.ts) when it is fitted or read, and drawn by xinema.
 */
export interface MeshPart {
  color: string
  verts: number[]
  faces: number[][]
  turn?: number[]
}

/** A transparent PNG a 2D object shows: its project file and pixels (an uploaded PNG, or an SVG drawn into one). */
interface RasterArt {
  file: string
  width: number
  height: number
}

/** The original file an object was converted from: an uploaded one, or one an outside service made (kept so a later renderer can read it). */
export interface ObjectSource {
  file: string
  name: string
  format: 'svg' | 'png' | 'glb' | 'gltf'
}

/** A 3D model's camera: `yaw`・`pitch` in degrees, `distance` a multiple of the fitted distance, `fov` in degrees. */
interface ModelCamera {
  yaw?: number
  pitch?: number
  distance?: number
  fov?: number
}

/** The light on a 3D model: the sky and ground colours and how strong each light is. */
interface ModelLight {
  sky?: string
  ground?: string
  hemisphere?: number
  directional?: number
  direction?: [number, number, number]
}

/** The built-in 3D shapes of xinema's `model` node. The old stored shapes (orb・cube・ring・cone) read as these. */
export const BUILTIN_MODELS = ['builtin:orb', 'builtin:cube', 'builtin:ring', 'builtin:cone'] as const
export type BuiltinModel = (typeof BUILTIN_MODELS)[number]

/** How heavy a model is (an estimate in bytes, counted the same way xinema counts it). */
export interface ModelWeight {
  triangles: number
  texturePixels: number
  estimatedBytes: number
}

/**
 * A 3D model: the GLB (or a built-in shape), the motion to play, and the camera and light.
 * Where it stands and how big it is are the clip's own `x`・`y`・`w`.
 */
export interface ModelArt {
  /** A built-in shape (`builtin:orb` …), a project file (`assets/…` or `objects/…`), or a `data:` GLB. */
  src: string
  /** The motion names in the GLB, for the picker. */
  clips?: string[]
  /** The motion to play (a name or its number). Missing = the first one. */
  clip?: string
  /** Start the motion again at its end. */
  loop?: boolean
  camera?: ModelCamera
  light?: ModelLight
  /** A built-in shape's colour (CSS). A GLB keeps its own materials. */
  color?: string
  /** What the GLB weighs, measured when it was uploaded or made. */
  weight?: ModelWeight
  /** A small PNG of the model (one frame, made when it was uploaded), for the shelf. An `assets/` path. */
  thumb?: string
}

/**
 * What an object draws: a 2D object is SVG `paths` (each `fill` is `#RRGGBB`, `d` is in the 0..100 box)
 * or a transparent PNG (`raster`), a 3D object is a `model` (a GLB or a built-in shape).
 */
export type ObjectArt = { paths: { d: string; fill: string }[] } | { model: ModelArt } | { raster: RasterArt }

/**
 * What an object clip draws: its art, and the sentence it was made from or the uploaded file's name.
 * Where it stands and how big it is are the clip's own `x`・`y`・`w`.
 */
export type ClipObject = ObjectArt & { prompt?: string; source?: ObjectSource }

/** How the object candidates are made (the mouth for the make-way; only `llm` is built). */
export const OBJECT_WAYS = ['llm', 'quiverai', 'tripo'] as const
export type ObjectWay = (typeof OBJECT_WAYS)[number]

/** The make-ways a kind may use (QuiverAI is flat SVG, Tripo is 3D). */
export function objectWaysFor(kind: ObjectKind): ObjectWay[] {
  return OBJECT_WAYS.filter((way) => way === 'llm' || (kind === 'object2d' ? way === 'quiverai' : way === 'tripo'))
}

/** One candidate the AI made from the sentence. `id` is `<generation>-<n>`. */
export interface ObjectCandidate {
  id: string
  art: ObjectArt
  /** The original file kept inside the work, when an outside service made one (QuiverAI SVG, Tripo GLB). */
  source?: ObjectSource
}

/** A round of candidates made from one sentence: kept so the person can pick, and adopted by `clips.set`. */
export interface ObjectGeneration {
  id: string
  kind: ObjectKind
  prompt: string
  way: ObjectWay
  candidates: ObjectCandidate[]
  /** Tripo is slow, so its round can still be running; the screen asks for it again. */
  status?: 'running' | 'done' | 'failed'
  error?: { code: string; message: string }
}

/** The typefaces a text clip can be set in: gothic = the captions' own, mincho = serif, maru = rounded. */
export const TEXT_FONTS = ['gothic', 'mincho', 'maru'] as const
export type TextFont = (typeof TEXT_FONTS)[number]
/** What stands behind a text clip's words: nothing, a dark band, or an outline and a soft shadow (the captions' own). */
export const TEXT_BACKS = ['none', 'band', 'shadow'] as const
export type TextBack = (typeof TEXT_BACKS)[number]

/** How a text clip looks. Where it stands and how big it is are the clip's own `x`・`y`・`w`. `color` is `#RRGGBB`. */
export interface TextLook {
  font: TextFont
  color: string
  back: TextBack
}

/**
 * The values every clip has, whatever its kind. `x`・`y` are the clip's
 * centre as shares of the picture (0 = left / top edge, 1 = right / bottom),
 * `w` its size (a share of the picture's width; for a picture or clip 1 = the
 * whole picture, for words 1 = their usual size), `opacity` 0〜1 and, for a
 * voice or a sound, `gainDb` (0 = as recorded).
 */
export const CLIP_VALUES = ['x', 'y', 'w', 'opacity', 'gainDb'] as const
export type ClipValue = (typeof CLIP_VALUES)[number]

/** How a value moves from one key to the next: a straight line, easing in / out / both, or staying until the next key. */
export const KEY_EASES = ['linear', 'in', 'out', 'inOut', 'hold'] as const
export type KeyEase = (typeof KEY_EASES)[number]

/** One keyframe: the value `v` at `t` seconds from the clip's start, and how it moves on to the next key (`ease`). */
export interface ClipKey {
  t: number
  v: number
  ease: KeyEase
}

/** A value's keyframes, by the value's name. A value with keys follows them; one without keeps the clip's own number. */
export type ClipKeys = Partial<Record<ClipValue, ClipKey[]>>

/**
 * One piece on a track: a picture, a clip, words, a voice, a sound or an
 * object, over a span of the video, with the values every kind shares and
 * their keyframes. A track holds any number of them.
 */
export interface Clip {
  /** Unique within its track. */
  id: string
  /** Where the clip starts, in seconds of the video. */
  fromSec: number
  /** Where it ends. Missing = the end of the video. */
  toSec?: number
  x: number
  y: number
  w: number
  opacity: number
  /** voice / sound: the volume in dB (0 = as recorded). */
  gainDb?: number
  keys?: ClipKeys
  title?: string
  /** image / video / voice / sound: the project file (`assets/…`, `audio/…`). */
  file?: string
  /** text: the words on screen. voice: the words read aloud. */
  text?: string
  credit?: string
  sourceUrl?: string
  /** Taken in with its terms unchecked (the same warning as a scene's picture). */
  unverified?: boolean
  /** object2d / object3d: the shape and color. */
  object?: ClipObject
  /** text: the typeface, colour and back. Missing = the default look (`startLook`). */
  look?: TextLook
}

/**
 * The 4 tracks every video starts with. They hold no piece of their own: they
 * draw what the scenes already have (pictures, captions, voices, songs).
 */
export const BASE_TRACKS = ['scenes', 'caption', 'voice', 'bgm'] as const
export type BaseTrack = (typeof BASE_TRACKS)[number]

/**
 * One row of the timeline. The list's order is the stacking order: the first
 * track is drawn in front. A track the person added holds any number of clips
 * (a picture, a clip, words, a voice, a sound or an object each, over a span of
 * the video); inside a track a later clip is drawn over an earlier one.
 */
export interface Track {
  id: string
  kind: TrackKind
  /** Set on the 4 starting tracks (see `BASE_TRACKS`). */
  base?: BaseTrack
  /** The label the person gave. Without one the screen shows the kind's name. */
  name?: string
  /** The clips, in the order they were put. The 4 starting tracks hold none (they draw what the scenes have). */
  clips?: Clip[]
}

export interface Scene {
  id: string
  holdSec?: number
}

export type MainRole = 'visual' | 'caption' | 'voice'

export type Effect =
  | { kind: 'glow' | 'zoom' | 'push'; amount: number }
  | { kind: 'rise'; sec: number }
  | { kind: 'flow'; dir: 'l' | 'r'; amount: number }
  | { kind: 'fade'; inSec: number; outSec: number }

type TimelineValue = ClipValue | 'rot' | 'pan' | 'glow.amount' | 'zoom.amount' | 'push.amount'
  | 'rise.sec' | 'flow.amount' | 'fade.inSec' | 'fade.outSec'

export interface TimelineClip extends Omit<Clip, 'toSec' | 'keys'> {
  scene?: string
  role?: MainRole
  beatId?: string
  musicId?: string
  lenSec?: number
  offsetSec?: number
  effectLenSec?: number
  appearance?: MainRole
  mediaType?: 'image' | 'video'
  voiceId?: string
  duck?: boolean
  rot?: number
  pan?: number
  fx?: Effect[]
  keys?: Partial<Record<TimelineValue, ClipKey[]>>
}

export type TimelineTrack = Pick<Track, 'id' | 'name'> & {
  main?: true
  clips: TimelineClip[]
} & (
  | { kind: 'sound'; soundKind: 'bgm' | 'sfx' }
  | { kind: Exclude<TrackKind, 'sound'> }
)

export interface Timeline {
  version: 1
  scenes: Scene[]
  tracks: TimelineTrack[]
  presets?: { id: string; name: string; color: string }[]
}

export interface AssetsBody {
  timeline?: Timeline
  music?: Record<string, MusicTrack>
  bgm?: Record<string, MusicCue | null>
  items: Record<string, AssetItem>
  /**
   * The timeline's tracks, front first. Missing on every video saved in the old shape:
   * those read as the 4 starting tracks (`tracksOf` in shared/tracks.ts).
   */
  tracks?: Track[]
}

export interface AudioBody {
  items: Record<string, BeatAudio>
}

export interface RenderBody {
  file: string
  durationSec: number
  renderedAt: string
  lufs?: number
  /** Size of the finished file on disk, stat'd once when it lands. */
  sizeBytes?: number
  /** What went into the file. Absent on videos written before the switches existed (= everything). */
  parts?: Required<RenderParts>
}

export interface RenderParts {
  captions?: boolean
  bgm?: boolean
  voice?: boolean
}

/** The body that belongs to each kind. */
export interface ArtifactBodies {
  brief: BriefBody
  research: ResearchBody
  script: ScriptBody
  beats: BeatsBody
  assets: AssetsBody
  audio: AudioBody
  render: RenderBody
}

export type ArtifactOf<K extends ArtifactKind> = Envelope<K, ArtifactBodies[K]>

/** Every artifact a project currently has. */
export type ArtifactSet = { [K in ArtifactKind]?: ArtifactOf<K> }

/* ------------------------------------------------------------------ stages */

export type StageState = 'done' | 'running' | 'stale' | 'missing'

export interface StageProgress {
  images: { done: number; total: number }
  audio: { done: number; total: number }
}

export interface StageStatus {
  kind: StageKind
  state: StageState
  summary: string
  /** Why it is stale, in one Japanese sentence. */
  reason?: string
  version?: number
  /** Only while `state === 'running'`, and only on the scenes stage. */
  progress?: StageProgress
  targetBeatIds?: string[]
  remake?: SceneRemake[]
}

export type RemakeWhy = 'missing' | 'words' | 'picture' | 'look' | 'voice'

export interface SceneRemake {
  beatId: string
  picture: boolean
  voice: boolean
  why: RemakeWhy[]
}

/**
 * The stages a run can be in: the two buttons (`beats`, `render`), and
 * `research` while the agent's `research` tool is at work — a long search that
 * shows its progress the way a button's run does. The brief and the script are
 * written by the agent (or typed in a panel) and are never a run.
 */
export type RunStage = 'research' | 'beats' | 'render'

/**
 * The last time a stage button was pressed on this project.
 *
 * A button run has no chat to report into, so this is where its outcome lives:
 * `startedAt` is what the header counts seconds from, and `error` is the only
 * place a failed run would otherwise be visible (the rail would just stop
 * saying `running` and leave the stage looking untouched).
 */
export interface RunInfo {
  runId: string
  stage: RunStage
  /** ISO timestamp. */
  startedAt: string
  state: 'running' | 'done' | 'error' | 'cancelled'
  finishedAt?: string
  /** One short Japanese sentence, when `state === 'error'`. */
  error?: string
  revision?: number
  updatedAt?: string
  stopping?: boolean
  origin?: 'button' | 'chat'
  tasks?: RunTaskProgress[]
}

type ProgressPhase = 'preparing' | 'waiting' | 'receiving' | 'retry' | 'validating' | 'saving' | 'rendering' | 'done' | 'error'

/** Observed events only; provider heartbeats are separate from content. */
export interface RunTaskProgress {
  id: string
  tool: string
  label: string
  detail?: string
  phase: ProgressPhase
  state: 'running' | 'done' | 'error'
  startedAt: string
  updatedAt: string
  deadlineAt?: string
  /**
   * Waiting for room on the server (the renderer) rather than working. Only
   * that it waits: never where it stands in the line or how many others do.
   */
  queued?: true
  slowAfterMs?: number
  providerLastEventAt?: string
  contentLastReceivedAt?: string
  count?: { done: number; total: number; failed?: number }
  render?: { rendered: number; total: number; encoded: number }
  retry?: { attempt: number; max: number; nextAt: string; reason: string }
  steps: { phase: ProgressPhase; label: string; at: string }[]
}

export interface ProjectStatus {
  stages: StageStatus[]
  /** The stage the user should look at next. */
  current: StageKind
  doneCount: number
  total: number
  /** The button run in flight, or the last one this server saw. */
  run?: RunInfo
  agent?: {
    chatId: string
    startedAt: string
    /** Sent, but waiting for room on the server. Never a place in the line or a count. */
    waiting?: true
  }
}

/** One row of GET /api/projects. */
export interface ProjectSummary {
  sizeBytes?: number
  id: string
  title: string
  createdAt: string
  updatedAt: string
  stage: StageKind
  stageState: StageState
  /** Progress for the list row: research that was never made (it is optional) is in neither number. */
  doneCount: number
  total: number
  kind: WorkKind
  format: Format
  durationSec?: number
  thumb?: string
}

/** GET /api/projects/:id — everything a screen needs in one answer. */
export interface ProjectView {
  id: string
  startError?: string
  title: string
  createdAt: string
  updatedAt: string
  artifacts: ArtifactSet
  status: ProjectStatus
  /** beats + assets + audio composed into the shape the Player renders. */
  video: { beats: Beat[]; durationSec: number }
}

/* -------------------------------------------------------------------- chat */

export interface Chat {
  id: string
  projectId: string
  title: string
  createdAt: string
  updatedAt: string
  /** The agent's own session, when the bridge keeps one. */
  agentSessionId?: string
}

export interface ToolEventRef {
  kind: ArtifactKind
  version: number
}

export interface ShownItem {
  n: number
  name: string
  note?: string
  kind: 'text' | 'image' | 'video' | 'audio' | 'file'
  file?: string
}

export interface Shown {
  id: string
  title: string
  pick: boolean
  items: ShownItem[]
  brief?: BriefAsk
}

export interface ShownPick {
  show: string
  n: number
  name: string
}

export type ChatEvent =
  | { type: 'user'; id: string; at: string; text: string; attachments?: AttachmentRef[]; marks?: Mark[]; pick?: ShownPick; auto?: true; quiet?: true }
  /** Deltas reuse the same id; the last one with `final: true` wins. */
  | { type: 'assistant'; id: string; at: string; text: string; final: boolean }
  | {
      type: 'tool'
      id: string
      at: string
      tool: string
      label: string
      detail?: string
      status: 'running' | 'done' | 'error'
      progress?: { done: number; total: number }
      elapsedSec?: number
      refs?: ToolEventRef[]
      preview?: { before?: string; after?: string; beatId?: string }
      show?: Shown
      decided?: Decided[]
      notes?: string[]
    }
  | { type: 'error'; id: string; at: string; text: string; retry?: 'continue' }
  | { type: 'cancelled'; id: string; at: string; auto?: 'stop' | 'send' }

/**
 * What GET /api/chats/:chatId/stream sends: the chat's own events, plus the
 * two things a tool call changes outside the chat. One `type` field tells them
 * apart, and the SSE `event:` name repeats it for a client that would rather
 * subscribe than switch.
 */
export type ChatStreamEvent =
  | ChatEvent
  | { type: 'status'; status: ProjectStatus }
  | { type: 'artifact'; kind: ArtifactKind; version: number }

/** One line of `events.jsonl` — the audit trail of every tool call. */
export interface ToolLogEntry {
  at: string
  chatId?: string
  /** Who asked for it: the chat, or a stage button (which has no chat). */
  by?: 'chat' | 'button'
  tool: string
  input: unknown
  result?: { kind?: ArtifactKind; from?: number; to?: number; summary?: string }
  error?: string
  /** The model and connection a tool that calls one ran on (the research tool), so a failed run can be traced to them. */
  model?: string
  connection?: { id: string; name: string; kind: 'openrouter' | 'openai' }
  ms: number
}

export interface MusicCue {
  trackId: string
  gainDb: number
  fadeIn?: boolean
  fadeOut?: boolean
  duck?: boolean
}

export interface MusicTrack {
  id: string
  file: string
  title: string
  source: 'generated' | 'web' | 'upload'
  credit: string
  sourceUrl?: string
  unrestricted?: boolean
  addedAt?: string
}
export interface MediaCandidate {
  id: string
  kind: 'image' | 'video' | 'music'
  title: string
  url: string
  sourceUrl: string
  previewUrl?: string
  durationSec?: number
  license: string
  creator?: string
  unrestricted: boolean
}

export interface VideoClip {
  id: string
  /** Path relative to the project data dir, e.g. `assets/clips/<id>.mp4`. Always 720×1280, no sound. */
  file: string
  prompt: string
  /** The model id, or `mock`. */
  model: string
  durationSec: number
  /** true when the clip started from a picture rather than from words alone. */
  fromImage: boolean
  /** USD as OpenRouter reported it; absent for the mock and when it did not say. */
  costUsd?: number
  createdAt: string
}

type VideoJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

/** Where a running job is, for the line under the spinner. */
export type VideoJobPhase = 'queued' | 'submitting' | 'generating' | 'downloading' | 'finishing'

/** What `POST /media/video/generate` takes. */
export interface VideoGenerateRequest {
  prompt: string
  /** Seconds, 1–30. The provider rounds it to what the model can do. Default 5. */
  durationSec?: number
  /** A picture already in the project (`assets/…`), used as the first frame. */
  imageFile?: string
  /** Or a public https URL of one. `imageFile` wins when both are given. */
  imageUrl?: string
  /** The scene it is for. Only recorded: the finished clip goes to the library either way. */
  beatId?: string
}

/**
 * One generation, from the request to the finished clip. Polled with
 * `GET /media/video/jobs/:jobId` until `status` is not `queued` or `running`.
 */
export interface VideoJob {
  id: string
  status: VideoJobStatus
  phase?: VideoJobPhase
  prompt: string
  durationSec: number
  model: string
  provider: 'openrouter' | 'mock'
  beatId?: string
  fromImage: boolean
  startedAt: string
  updatedAt: string
  finishedAt?: string
  /** Seconds since it started; frozen once it has finished. */
  elapsedSec: number
  /** OpenRouter's own id for the job, for finding it on their side. */
  providerJobId?: string
  error?: { code: string; message: string }
  /** Present when `status` is `done`. */
  clip?: VideoClip
}

/** `GET /music/options`: which route makes a song, and what one costs when that is known. */
export interface MusicMakeOptions {
  provider: 'openrouter'
  /** The OpenRouter model that would run. */
  model?: string
}

/** `GET /media/image/options`: which model draws a picture, and what one costs when that is known. */
export interface ImageMakeOptions {
  /** The model that would run. */
  model?: string
}

export interface VideoOptions {
  provider: 'openrouter' | 'mock'
  /** The model that would run. Absent with the mock. */
  model?: string
  /** Lengths the model can make, in seconds; null when it does not say. */
  durations: number[] | null
  /** Whether a first-frame picture is accepted. */
  image: boolean
  /** USD per second at the resolution that would be asked for, when the list price is per second. */
  pricePerSecondUsd?: number
  /** true when the model cannot make 9:16 and the result is cropped from another shape. */
  cropped: boolean
  unavailable?: 'no_model' | 'no_key'
}
