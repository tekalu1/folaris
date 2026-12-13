import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { RenderBody, RunInfo, RunTaskProgress } from '@shared/types'
import '../../i18n'
import { ExportPanel } from './ExportPanel'

const realError = console.error.bind(console)
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].includes('useLayoutEffect does nothing on the server')) return
    realError(...args)
  })
})
afterAll(() => vi.restoreAllMocks())

const T0 = '2026-12-01T10:00:00.000Z'
const T1 = '2026-12-01T10:05:00.000Z'

const video: RenderBody = { file: 'render/video.mp4', durationSec: 42, renderedAt: T1, sizeBytes: 12_400_000, parts: { captions: true, bgm: false, voice: true } }

function task(over: Partial<RunTaskProgress>): RunTaskProgress {
  return { id: 't1', tool: 'render', label: 'Exporting video', phase: 'rendering', state: 'running', startedAt: T0, updatedAt: T0, steps: [], ...over }
}

function runOf(over: Partial<RunInfo>): RunInfo {
  return { runId: 'r1', stage: 'render', startedAt: T0, state: 'running', ...over }
}

type Props = Parameters<typeof ExportPanel>[0]
const draw = (props: Partial<Props>) =>
  renderToStaticMarkup(
    createElement(ExportPanel, {
      projectId: 'p1',
      title: 'Morning light: Three stories',
      seconds: 42,
      stale: false,
      unverified: 0,
      starting: false,
      stopping: false,
      held: false,
      empty: false,
      compact: false,
      onExport: () => undefined,
      onStop: () => undefined,
      ...props,
    }),
  )

const switches = (html: string) => [...html.matchAll(/role="switch"[^>]*aria-checked="(true|false)"|aria-checked="(true|false)"[^>]*role="switch"/g)].map((m) => (m[1] ?? m[2]) === 'true')

describe("export panel", () => {
  it("shows format, quality and switches", () => {
    const html = draw({})
    expect(html).toContain('aria-label="Export"')
    expect(html).toContain('Morning light_ Three stories.mp4')
    expect(html).toContain('1080p · 0:42')
    expect(html).toContain('Vertical')
    expect(switches(html)).toEqual([true, true, true])
    expect(html).toContain('Export')
    expect(html).not.toContain('role="progressbar"')
  })

  it("recalls previous options", () => {
    const html = draw({ render: video })
    expect(switches(html)).toEqual([true, false, true])
    expect(html).toContain('Exported')
    expect(html).toContain('12 MB')
    expect(html).toContain('View')
    expect(html).toContain('Save')
    expect(html).toContain('Again')
  })

  it("shows export progress", () => {
    const html = draw({ run: runOf({ tasks: [task({ render: { rendered: 60, total: 100, encoded: 20 } })] }) })
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuenow="40"')
    expect(html).toContain('40%')
    expect(html).toContain('Exporting')
    expect(html).toContain('aria-label="Stop exporting"')
    expect(html.match(/role="switch"[^>]*disabled=""|disabled=""[^>]*role="switch"/g)).toHaveLength(3)
    expect(html).not.toContain('Exported')
  })

  it("shows queue state", () => {
    const html = draw({ run: runOf({ tasks: [task({ queued: true, phase: 'waiting', label: 'Queue' })] }) })
    expect(html).toContain('Waiting for a turn')
    expect(html).toContain('aria-valuenow="0"')
  })

  it("handles startup", () => {
    const html = draw({ starting: true })
    expect(html).toContain('role="progressbar"')
    expect(html.match(/<button\b.*?<\/button>/gs)?.join('') ?? '').not.toContain('>Export<')
  })

  it("offers retry on failure", () => {
    const html = draw({ run: runOf({ state: 'error', error: 'The renderer timed out.', finishedAt: T1 }) })
    expect(html).toContain('role="alert"')
    expect(html).toContain('The renderer timed out.')
    expect(html).toMatch(/<button[^>]*>.*Export/)
    expect(html).not.toContain('Exported')
  })

  it("shows only newer failures", () => {
    const old = runOf({ state: 'error', error: 'Previous error', finishedAt: T0 })
    const html = draw({ run: old, render: video })
    expect(html).not.toContain('Previous error')
    expect(html).toContain('Exported')
    const newer = runOf({ state: 'error', error: 'New error', finishedAt: '2026-12-01T11:00:00.000Z' })
    expect(draw({ run: newer, render: video })).toContain('New error')
  })

  it("handles cancellation", () => {
    const html = draw({ run: runOf({ state: 'cancelled', finishedAt: T1 }) })
    expect(html).toContain('Export stopped')
    expect(html).toContain('Export')
  })

  it("reports changes after export", () => {
    const html = draw({ render: video, stale: true, unverified: 2 })
    expect(html).toContain('Export again to get the current version')
    expect(html).toContain('2 item(s) with unchecked terms')
  })

  it("disables unavailable exports", () => {
    expect(draw({ empty: true })).toContain('You can export once there are scenes')
    expect(draw({ held: true })).toMatch(/<button[^>]*disabled=""[^>]*>.*Export/)
  })
})
