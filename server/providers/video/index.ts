import type { VideoProvider } from '../index'
import { mockVideo } from './mock'
import { openrouterBlock, openrouterVideo } from './openrouter'

export function getVideo(): VideoProvider {
  return process.env.VIDEO_PROVIDER === 'mock' ? mockVideo : openrouterVideo
}

/** Why a clip cannot be made right now, or undefined when it can. */
export function videoBlock(): 'no_model' | 'no_key' | undefined {
  return process.env.VIDEO_PROVIDER === 'mock' ? undefined : openrouterBlock()
}
