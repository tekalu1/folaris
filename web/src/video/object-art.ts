import type { ModelArt, ObjectArt } from '@shared/types'
import { baseTokens } from '../design/tokens'


function art2d(paths: { d: string; fill: string }[]): string {
  return paths.map((p) => `<path d="${p.d}" fill="${p.fill}"/>`).join('')
}

/** A 3D model's mark in the 0..100 box: the built-in shape, or a cube for a GLB. */
function art3d(model: ModelArt): string {
  const fill = model.color ?? baseTokens['art-sage']
  const dark = baseTokens['art-teal']
  switch (model.src) {
    case 'builtin:orb':
      return `<circle cx="50" cy="50" r="34" fill="${fill}"/><ellipse cx="50" cy="50" rx="46" ry="14" fill="none" stroke="${dark}" stroke-width="2" transform="rotate(-18 50 50)"/>`
    case 'builtin:ring':
      return `<circle cx="50" cy="50" r="30" fill="none" stroke="${fill}" stroke-width="18"/>`
    case 'builtin:cone':
      return `<path d="M50 16 80 78 20 78Z" fill="${fill}"/><ellipse cx="50" cy="78" rx="30" ry="8" fill="${dark}"/>`
    default:
      // cube: a hexagon with the three visible faces.
      return `<path d="M50 14 82 32 82 68 50 86 18 68 18 32Z" fill="${fill}"/><path d="M50 14 82 32 50 50 18 32Z" fill="${dark}" opacity=".35"/><path d="M50 50 82 32 82 68 50 86Z" fill="${baseTokens['art-shade']}"/>`
  }
}

function artSvg(art: ObjectArt): string {
  const body = 'paths' in art ? art2d(art.paths) : 'model' in art ? art3d(art.model) : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`
}

export function artPicture(art: ObjectArt): string {
  return `data:image/svg+xml,${encodeURIComponent(artSvg(art))}`
}
