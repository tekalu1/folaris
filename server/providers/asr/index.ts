import type { AsrProvider } from '../index'
import { envConnection } from '../../settings'
import { openrouterAsr } from './openrouter'

/** ASR has no mock: without a key the step is simply skipped. */
export function getAsr(): AsrProvider | null {
  return envConnection().key ? openrouterAsr : null
}
