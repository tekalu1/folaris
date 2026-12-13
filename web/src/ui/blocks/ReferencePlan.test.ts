import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { BriefBody, Reference, ReferenceAnalysis } from '@shared/types'
import { PlanSummary, ReferencePlan, ReferenceStatus } from './ReferencePlan'


const plan = { id: 'p', status: 'proposed', conditions: 'walk', count: 2, includeStats: true } as const
const item: Reference = { id: 'r', kind: 'url', site: 'youtube', title: 'walk', by: 'user', at: '' }
const analysis: ReferenceAnalysis = {
  status: 'partial', durationSec: 300, error: 'gap',
  segments: [
    { startSec: 0, endSec: 240, attempts: 1, status: 'complete' },
    { startSec: 240, endSec: 300, attempts: 2, status: 'failed', error: 'gap' },
  ],
  scenes: [{ id: 'scene', startSec: 0, endSec: 240, estimates: [] }],
}
const card = (fields: Partial<Reference>, busy = false) => renderToStaticMarkup(createElement(ReferenceStatus, {
  item: { ...item, ...fields }, busy, onView: vi.fn(), onUpload: vi.fn(), onRead: vi.fn(), onRemove: vi.fn(),
}))
const chat = (brief: Partial<BriefBody>, busy = new Set<string>()) => renderToStaticMarkup(createElement(ReferencePlan, {
  brief: brief as BriefBody, busy, blocked: false, onDecide: vi.fn(), onContinue: vi.fn(),
}))

it("restores collection filters", () => {
  const html = chat({ referencePlan: plan })
  for (const label of ['Script (required)', 'Why it grew', 'walk', 'Collect videos', 'Skip collection']) expect(html).toContain(label)
  expect(chat({ referencePlan: plan }, new Set(['plan']))).toContain('Applying plan')
  const saved = { ...plan, status: 'confirmed' as const }
  expect(renderToStaticMarkup(createElement(PlanSummary, { plan: saved, busy: false, onEdit: vi.fn() }))).toContain('Edit')
  expect(chat({ referencePlan: saved })).toContain('Resume collection')
})
it("restores manual additions", () => {
  expect(card({})).toContain('Read script')
  expect(card({ kind: 'image' })).toBe('')
  const html = card({ analysis: { ...analysis, status: 'reading', remainingSec: 30 } }, true)
  for (const label of ['Heavy', 'About 30 s left', '1 parts read', '1 failed']) expect(html).toContain(label)
  expect(html).not.toContain('Retry')
})
it.each([[1, 'Reading'], [2, 'Retrying']] as const)('shows current part on attempt %i', (attempts, label) => {
  const segments = [analysis.segments[0]!, { ...analysis.segments[1]!, status: 'reading' as const, attempts }]
  const html = card({ analysis: { ...analysis, status: 'reading', segments } }, true)
  expect(html).toContain(`${label} part 2 of 2`)
  expect(html).toContain('1 parts read · 0 failed')
})
it("recovers from network failures", () => {
  const html = renderToStaticMarkup(createElement(ReferenceStatus, {
    item, busy: false, requestFailed: true, onView: vi.fn(), onRead: vi.fn(), onRemove: vi.fn(), onUpload: vi.fn(),
  }))
  for (const label of ['Could not retrieve the reading result', 'Retry', 'Remove']) expect(html).toContain(label)
})
it("shows visibility and attachment status", () => {
  for (const availability of ['private', 'unlisted'] as const) {
    expect(card({ metadata: { availability }, analysis: { ...analysis, status: 'failed' } })).toContain('Upload video')
  }
  const html = card({ kind: 'video', file: 'attachments/v', analysis: { ...analysis, status: 'complete', segments: [] } })
  for (const label of ['Scenes · 1', 'No growth data', 'Suggestions · 0', 'Draft', 'View']) expect(html).toContain(label)
})
it("retries failures only", () => {
  const html = card({ analysis })
  for (const label of ['Duration', 'Order', 'Overlap', 'Gaps', 'Retry failed parts', 'Remove']) expect(html).toContain(label)
  expect(chat({ references: [{ ...item, analysis }] })).toContain('Continue with available scenes')
  expect(chat({ references: [{ ...item, analysis: { ...analysis, continued: true } }] })).toBe('')
})
