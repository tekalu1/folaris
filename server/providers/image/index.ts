import type { ImageProvider } from '../index'
import { roleSelection } from '../../settings'
import { mockImage } from './mock'
import { openrouterImage } from './openrouter'

/**
 * `IMAGE_PROVIDER` wins when it is set. Otherwise OpenRouter draws whenever
 * the image role's connection has a key (the model is the saved one,
 * `OPENROUTER_IMAGE_MODEL`, or the default); with no key the mock stands in.
 */
export function getImage(): ImageProvider {
  switch (process.env.IMAGE_PROVIDER) {
    case 'openrouter':
      return openrouterImage
    case 'mock':
      return mockImage
  }
  return roleSelection('image').connection.key ? openrouterImage : mockImage
}
