import { expect, it } from 'vitest'
import { musicTitle } from './music-title'

it('translates older generated music labels but preserves imported titles and custom text', () => {
  const track = { id: 'a', file: 'a.mp3', credit: '', source: 'generated' as const, title: '\u8efd\u3084\u304b\u306a' }
  expect(musicTitle(track)).toBe('Light and easy')
  expect(musicTitle({ ...track, title: '\u660e\u308b\u3044、bells、\u306f\u3084\u3044' })).toBe('Upbeat, bells, Fast')
  expect(musicTitle({ ...track, title: '\u590f、\u6d77' })).toBe('\u590f、\u6d77')
  expect(musicTitle({ ...track, source: 'upload' })).toBe(track.title)
})
