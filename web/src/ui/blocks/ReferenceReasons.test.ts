import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { Reference, ReferenceStats } from '@shared/types'
import { ReferenceReasons } from './ReferenceReasons'
import { ReferencePolicy } from './ReferencePolicy'

const item: Reference = {
  id: 'r', title: 'travel', by: 'user', at: '', kind: 'url',
  analysis: { status: 'complete', durationSec: 6, segments: [], scenes: [
    { id: 'one', startSec: 0, endSec: 6, estimates: [] },
  ] },
  reasons: ['hook', 'music', 'contrast'].map(text => ({ text, sceneIds: ['one'] })),
}
function show(stats?: ReferenceStats) {
  return renderToStaticMarkup(createElement(ReferenceReasons, {
    item: { ...item, metadata: { availability: 'public', videoId: 'a', analysisUrl: '', durationSec: 6, publishedOn: '2026-01-01', stats } },
    onScene: vi.fn(),
  }))
}

it("omits missing metrics", () => {
  for (const html of [show(), show({}), show({ recent: [{ videoId: 'a' }] })]) {
    expect(html).toContain('No growth data')
    expect(html).not.toMatch(/data-video-id| times|×|Hypotheses|Published|Views/)
  }
  const html = renderToStaticMarkup(createElement(ReferencePolicy, { item, targetCount: 5, onSave: vi.fn() }))
  expect(html).toContain('Add suggestion')
  expect(html).not.toMatch(/<button[^>]* disabled=/)
})

it("shows metrics and hypotheses", () => {
  const html = show({ views: 1200, recent: [{ videoId: 'a', views: 1200 }], reactions: [{ topic: 'intro', count: 43 }] })
  for (const word of ['1,200', '2026-01-01', 'Hypotheses', 'hook', 'music', 'contrast', 'intro', '43 mentions', 'data-target="true"']) {
    expect(html).toContain(word)
  }
  expect(html.match(/Scene 1/g)).toHaveLength(3)
  expect(html).not.toMatch(/Likes| times|×/)
})
