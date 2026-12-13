import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { BriefBody } from '@shared/types'
import '../../i18n'
import { BriefDoc } from './BriefDoc'
import { FormatMenu } from './FormatMenu'

const realError = console.error.bind(console)
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].includes('useLayoutEffect does nothing on the server')) return
    realError(...args)
  })
})
afterAll(() => vi.restoreAllMocks())

const brief = { title: 'Rainy day', theme: 'Rain sounds', targetSec: 30, voice: { voiceId: 'v', speed: 1 } } as unknown as BriefBody
const formatOps = { scenes: [{ id: 'b1', n: 1 }], onFormat: async () => true, onRemake: () => undefined, held: false }
const draw = (body: BriefBody) => renderToStaticMarkup(createElement(BriefDoc, { projectId: 'p', brief: body, events: [], narrow: false, onSave: () => undefined, formatOps }))

describe("brief rows", () => {
  it("shows method, format and music", () => {
    const html = draw({ ...brief, kind: 'studio', format: '16:9', music: { mood: 'Rain with piano', tempo: 'slow' } })
    expect(html).toContain('Approach')
    expect(html).toContain('Free-form')
    expect(html).toContain('>Format<')
    expect(html).toContain('16:9')
    expect(html).toContain('1920 × 1080')
    expect(html).toContain('BGM')
    expect(html).toContain('Rain with piano')
    expect(html).toContain('Slow')
    expect(html).not.toContain('View')
  })

  it("includes short style", () => {
    const short = draw({ ...brief, kind: 'short' })
    expect(short).toContain('Style')
    expect(short).toContain('Explainer')
    expect(short).toContain('6 decided')
    expect(short).not.toContain('Rain sounds')
    const free = draw({ ...brief, kind: 'studio' })
    expect(free).not.toContain('Style')
    expect(free).toContain('5 decided')
  })

  it("shows automatic choices", () => {
    const auto = draw({ ...brief, kind: 'short', style: { pick: 'auto', chosen: 'story' } })
    expect(auto).toContain('AI&#x27;s choice (Story)')
    const custom = draw({ ...brief, kind: 'short', style: { pick: 'custom', text: 'Compare and choose' } })
    expect(custom).toContain('Compare and choose')
    expect(custom).toContain('my words')
  })

  it("defaults to portrait", () => {
    const html = draw(brief)
    expect(html).toContain('1080 × 1920')
    expect(html).toContain('Chosen to match the video')
  })
})

describe("format menu triggers", () => {
  const draws = (look: 'chip' | 'row') => renderToStaticMarkup(createElement(FormatMenu, { ...formatOps, format: '4:5', look }))

  it("labels the preview", () => {
    const html = draws('chip')
    expect(html).toContain('4:5')
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).toContain('aria-expanded="false"')
  })

  it("shows dimensions in the brief", () => {
    const html = draws('row')
    expect(html).toContain('4:5')
    expect(html).toContain('1080 × 1350')
  })
})
