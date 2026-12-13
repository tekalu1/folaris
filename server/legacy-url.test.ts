import { describe, expect, it } from 'vitest'
import { legacyHostTarget, legacyPathToNew } from './legacy-url'

describe('the legacy editor paths', () => {
  it('maps the old screens to where they are now', () => {
    expect(legacyPathToNew('/')).toBe('/')
    expect(legacyPathToNew('/p/new')).toBe('/')
    expect(legacyPathToNew('/p/4f0c8a1e')).toBe('/p/4f0c8a1e')
    expect(legacyPathToNew('/p/4f0c8a1e/')).toBe('/p/4f0c8a1e')
    expect(legacyPathToNew('/admin')).toBe('/admin')
    expect(legacyPathToNew('/admin/users')).toBe('/admin?tab=users')
    expect(legacyPathToNew('/help')).toBe('/help')
  })

  it('does not mistake a new path for an old one', () => {
    expect(legacyPathToNew('/p/4f0c8a1e/plan')).toBeNull()
    expect(legacyPathToNew('/p/not an id')).toBeNull()
    expect(legacyPathToNew('/admin/models')).toBeNull()
    expect(legacyPathToNew('/nothing-here')).toBeNull()
  })

  it('sends anything unknown on the old host to the list, as the old router did', () => {
    expect(legacyHostTarget('/nothing-here')).toBe('/')
    expect(legacyHostTarget('/p/4f0c8a1e')).toBe('/p/4f0c8a1e')
    expect(legacyHostTarget('/admin/users')).toBe('/admin?tab=users')
  })
})
