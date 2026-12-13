import type { ResearchBody } from '../../../shared/types'
import { roleSelection } from '../../settings'
import { mockResearch } from './mock'
import { openrouterResearch } from './openrouter'

/** What `research` asks for: a theme, optionally the searches to run. */
export interface ResearchRequest {
  audience?: string
  angle?: string
  tone?: string
  theme: string
  targetSec: number
  queries?: string[]
  maxSources?: number
}

export interface ResearchProvider {
  name: 'openrouter' | 'mock'
  /** Model used, for the artifact's `producedBy.model`. */
  model?: string
  /** The connection the model is called through, for the log of the tool run. */
  connection?: { id: string; name: string; kind: 'openrouter' | 'openai' }
  run(request: ResearchRequest, signal?: AbortSignal): Promise<ResearchBody>
}

/**
 * Web research uses OpenRouter's search tool and checks the returned citations.
 * No key means the keyless stand-in, so
 * the whole flow still runs end to end.
 */
export function getResearch(): ResearchProvider {
  return roleSelection('research').connection.key ? openrouterResearch : mockResearch
}
