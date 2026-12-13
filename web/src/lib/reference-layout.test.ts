import { expect, it } from 'vitest'
import type { Reference } from '@shared/types'
import { originalAt, placed, toggleFrame } from './reference-layout'

const item: Reference = { id: 'r', kind: 'video', title: '', by: 'user', at: '' }

it("seeks attached videos precisely", () => {
  expect(originalAt(item, 3.25, '/files/example')).toEqual({ video: true, href: '/files/example#t=3.25' })
  expect(originalAt({ ...item, metadata: { availability: 'private' } }, 3)).toBeNull()
  const source = originalAt({ ...item, metadata: {
    availability: 'public', videoId: 'sample', analysisUrl: '', publishedOn: '', durationSec: 15,
  } }, 3.25)
  expect(source?.href).toBe('https://www.youtube.com/watch?v=sample&t=3s')
  expect(source?.embed).toBe('https://www.youtube-nocookie.com/embed/sample?start=3')
})

it("places missing caption boxes", () => {
  const top = placed(null, 'top')
  expect(placed(top, 'middle').y).toBeGreaterThan(top.y)
  expect(placed({ ...top, height: 100 }, 'bottom').y).toBe(0)
})

it("fills missing subject bounds", () => {
  const person = toggleFrame([], 'person', 'walk', -1)
  const both = toggleFrame(person, 'diagram', 'map', -1)
  const changed = toggleFrame(both, 'person', 'walk', 0)
  expect(changed[0]?.box).toBeNull()
  expect(changed[1]).toEqual(both[1])
  expect(toggleFrame(changed, 'person', 'walk', 0)).toEqual(both)
  expect(person).toHaveLength(1)
})
