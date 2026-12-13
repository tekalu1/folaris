import type { VideoProps } from '../../shared/types'

export interface EngineProgress {
  /** 0..1 over the whole job (drawing and encoding). */
  ratio: number
  renderedFrames: number
  encodedFrames: number
  totalFrames: number
  /** What is happening now, in the engine's terms: `drawing`, `encoding` or `muxing`. */
  stage: 'drawing' | 'encoding' | 'muxing'
}

export interface EngineRequest {
  /** What the composition is drawn from. Every file in it is a URL the engine can fetch. */
  props: VideoProps
  /** Absolute path of the mp4 to write. The engine writes it in one go; the caller moves it into place. */
  outputFile: string
  signal?: AbortSignal
  onProgress: (progress: EngineProgress) => void
}

type RenderEngine = (request: EngineRequest) => Promise<void>

interface EngineModule {
  render: RenderEngine
}

let override: EngineModule | undefined


function renderEngineName(): 'xinema' | 'fake' {
  const name = process.env.RENDER_ENGINE
  if (name === 'fake') return name
  if (!name || name === 'xinema') return 'xinema'
  throw new Error('Invalid RENDER_ENGINE')
}

async function loadEngine(): Promise<EngineModule> {
  if (override) return override
  return renderEngineName() === 'fake' ? import('./engine-fake') : import('./engine-xinema')
}

export async function renderWithEngine(request: EngineRequest): Promise<void> {
  const engine = await loadEngine()
  await engine.render(request)
}
