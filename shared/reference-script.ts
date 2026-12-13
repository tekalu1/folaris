import type { Reference } from './types'

export function referenceScript(ref: Reference) {
  const unmatched = new Set(ref.corrections)
  const scenes = (ref.analysis?.scenes ?? []).map(({ estimates, ...scene }) => ({
    ...scene,
    parts: estimates.map((estimate) => {
      const correction = ref.corrections?.find((edit) =>
        edit.sceneId === scene.id && edit.startSec === estimate.startSec && edit.endSec === estimate.endSec,
      )
      if (correction) unmatched.delete(correction)
      return { ...estimate, ...correction?.changes }
    }),
  }))
  return { scenes, unmatched: [...unmatched] }
}
