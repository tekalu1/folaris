import type { LlmProvider } from '../index'
import { mockLlm } from './mock'
import { modelOverrides, roleSelection, savedRoles } from '../../settings'
import { openrouterLlm, openrouterScriptLlm } from './openrouter'

export function getLlm(purpose?: 'script'): LlmProvider {
  const text = roleSelection('text')
  const roles = savedRoles()
  if (purpose === 'script' && roles.script && process.env.LLM_PROVIDER !== 'mock') {
    return openrouterScriptLlm(roles.script.model)
  }
  if (modelOverrides() && text.connection.key && process.env.LLM_PROVIDER !== 'mock') return openrouterLlm
  switch (process.env.LLM_PROVIDER) {
    case 'openrouter':
      return openrouterLlm
    case 'mock':
      return mockLlm
  }
  if (text.connection.key) return openrouterLlm
  return mockLlm
}

/** Which provider getLlm() answers with, for /api/health, without failing on a missing key. */
export function llmName(): LlmProvider['name'] {
  return getLlm().name
}
