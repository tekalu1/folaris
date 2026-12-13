import type { TtsProvider } from '../index'
import { roleSelection } from '../../settings'
import { mockTts } from './mock'
import { openrouterTts } from './openrouter'

/**
 * Which service reads the narration. `TTS_PROVIDER` is the operator's override;
 * without it the real voice is OpenRouter whenever its key is present, and the
 * mock otherwise. Values left over from older deployments fall through to that
 * same default.
 */
export function getTts(): TtsProvider {
  switch (process.env.TTS_PROVIDER) {
    case 'openrouter':
      return openrouterTts
    case 'mock':
      return mockTts
  }
  return roleSelection('tts').connection.key ? openrouterTts : mockTts
}
