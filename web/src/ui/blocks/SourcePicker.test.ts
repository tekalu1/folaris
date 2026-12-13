import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import '../../i18n'
import type { SourceItem, Sources } from '../../lib/sources'
import { SourcePicker } from './SourcePicker'

const realError = console.error.bind(console)
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].includes('useLayoutEffect does nothing on the server')) return
    realError(...args)
  })
})
afterAll(() => vi.restoreAllMocks())

const never = () => new Promise<never>(() => undefined)
const sources: Sources = { search: never, make: never, upload: never, makeInfo: never }

function made(key: string, name: string, kind: SourceItem['kind']): SourceItem {
  return { key, from: 'make', kind, name, made: true, durationSec: 42, ref: { type: 'attachment', attachment: { id: key, name, kind: kind === 'video' ? 'video' : kind === 'object2d' || kind === 'object3d' ? 'other' : kind, bytes: 0 } } }
}

const draw = (props: Partial<Parameters<typeof SourcePicker>[0]>) => renderToStaticMarkup(createElement(SourcePicker, { kind: 'image', sources, onPick: () => undefined, ...props }))

describe("source picker", () => {
  it("offers search, generation and upload", () => {
    const html = draw({ defaultQuery: 'Morning light' })
    expect(html.match(/role="radio"/g)).toHaveLength(3)
    expect(html).toContain('Search')
    expect(html).toContain('Make')
    expect(html).toContain('Upload')
    expect(html).toContain('type="search"')
    expect(html).toContain('value="Morning light"')
  })

  it("includes prompts and prior results", () => {
    const html = draw({ defaultMode: 'make', defaultPrompt: 'sunrise', defaultMade: [made('make:1', 'generated option 1', 'image')] })
    expect(html).toContain('<textarea')
    expect(html).toContain('sunrise')
    expect(html).toContain('Use generated option 1')
    expect(html).toContain('Make again')
  })

  it("lists upload constraints", () => {
    expect(draw({ defaultMode: 'up', kind: 'video' })).toContain('MP4, MOV · up to 200 MB')
    expect(draw({ defaultMode: 'up', kind: 'audio' })).toContain('MP3, WAV · up to 50 MB')
  })

  it("shows music as radio options", () => {
    const html = draw({ kind: 'audio', defaultMode: 'make', value: 'make:2', defaultMade: [made('make:1', 'Option 1', 'audio'), made('make:2', 'Option 2', 'audio')] })
    expect(html).toContain('role="radiogroup"')
    expect(html).toMatch(/aria-checked="true"[^>]*>(?:(?!<\/button>).)*Option 2/)
    expect(html).toContain('0:42')
  })

  it("offers mood chips", () => {
    const html = draw({
      kind: 'audio',
      defaultMode: 'make',
      value: 'make:1',
      made: [made('make:1', 'Option 1', 'audio'), made('make:2', 'Option 2', 'audio'), made('make:3', 'Option 3', 'audio')],
      subjects: ['Bright', 'Relaxed'],
      defaultPrompt: 'Bright',
      defaultSong: { tempo: 'fast', words: 'Ukulele' },
      rowMeta: () => 'today 19:42',
      removal: (item) => ({ locked: item.key === 'make:1', onRemove: () => undefined }),
    })
    expect(html).toMatch(/aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Bright/)
    expect(html).toMatch(/aria-pressed="false"[^>]*>(?:(?!<\/button>).)*Relaxed/)
    expect(html).toMatch(/aria-checked="true"[^>]*>(?:(?!<\/button>).)*Fast/)
    expect(html).toContain('value="Ukulele"')
    expect(html).not.toContain('<textarea')
    expect(html).toContain('Made')
    expect(html.match(/today 19:42/g)).toHaveLength(3)
    expect(html.match(/More actions for Option \d/g)).toHaveLength(3)
  })

  it("handles empty music prompts", () => {
    const html = draw({ kind: 'audio', defaultMode: 'make', subjects: ['Bright'] })
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Make/)
  })

  it("shows subject suggestions", () => {
    const html = draw({ defaultQuery: 'Morning walk', subjects: ['Morning walk', 'Park'] })
    expect(html).toContain("Subjects to show")
    expect(html).toContain('Park')
    expect(html).toMatch(/aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Morning walk/)
    expect(html).toMatch(/aria-pressed="false"[^>]*>(?:(?!<\/button>).)*Park/)
  })

  it("hides empty chip lists", () => {
    expect(draw({ defaultQuery: 'Morning walk' })).not.toContain("Subjects to show")
  })

  it("marks selected terms", () => {
    const references = [{ id: 'r1', title: 'Morning photo', kind: 'image' as const }, { id: 'r2', title: 'Article copy', kind: 'url' as const }]
    const html = draw({ defaultMode: 'make', defaultPrompt: 'Morning walk, Park', subjects: ['Park', 'Dog'], references, defaultRefIds: ['r1', 'zz'] })
    expect(html).toMatch(/aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Park/)
    expect(html).toMatch(/aria-pressed="false"[^>]*>(?:(?!<\/button>).)*Dog/)
    expect(html).toContain('References')
    expect(html).toContain('Morning photo')
    expect(html).not.toContain('Article copy')
    expect(draw({ kind: 'video', defaultMode: 'make', references })).not.toContain('Morning photo')
  })
})
