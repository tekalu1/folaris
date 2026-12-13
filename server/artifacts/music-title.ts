import type { MusicTrack } from '../../shared/types'

// Only translate labels assigned by earlier versions. Leave imported titles alone.
const labels: [RegExp, string][] = [
  [/^\u843d\u3061\u7740\u3044\u305f\u30d4\u30a2\u30ce$/u, 'Calm piano'],
  [/^\u3057\u3063\u3068\u308a\u3057\u305f$/u, 'Warm piano'],
  [/^\u4e0d\u601d\u8b70\u306a$/u, 'Mysterious'],
  [/^\u3059\u3063\u304d\u308a\u3057\u305f$/u, 'Focused'],
  [/^\u660e\u308b\u3044$/u, 'Upbeat'],
  [/^\u8efd\u3084\u304b\u306a$/u, 'Light and easy'],
  [/^\u3086\u3063\u304f\u308a$/u, 'Slow'],
  [/^\u3075\u3064\u3046$/u, 'Moderate'],
  [/^\u306f\u3084\u3044$/u, 'Fast'],
]

export function musicTitle(track: MusicTrack): string {
  if (track.source !== 'generated') return track.title
  const parts = track.title.split('、')
  let translated = false
  const title = parts.map((part, i) => {
    if (i !== 0 && i !== parts.length - 1) return part
    const match = labels.find(([pattern]) => pattern.test(part))
    if (!match) return part
    translated = true
    return match[1]
  }).join(', ')
  return translated ? title : track.title
}
