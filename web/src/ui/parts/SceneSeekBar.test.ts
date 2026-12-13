import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import '../../i18n'
import { Playhead } from '../../lib/playhead'
import { SceneSeekBar } from './SceneSeekBar'

vi.mock('../../lib/playhead', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../lib/playhead')>()
  return { ...mod, usePlayhead: <T,>(playhead: Playhead, select: (p: Playhead) => T) => select(playhead) }
})

describe("scene seek bar", () => {
  it("exposes playback slider", () => {
    const playhead = new Playhead()
    playhead.set(60, false)
    const html = renderToStaticMarkup(
      createElement(SceneSeekBar, {
        pieces: [
          { from: 0, to: 120 },
          { from: 120, to: 270 },
          { from: 270, to: 360 },
        ],
        total: 360,
        fps: 30,
        playhead,
        compact: true,
        onSeek: () => undefined,
        onGrab: () => undefined,
        onLetGo: () => undefined,
      }),
    )

    expect(html).toContain('role="slider"')
    expect(html).toContain('aria-label="Playback position"')
    expect(html).toContain('aria-valuetext="0:02 / 0:12"')
    expect(html.match(/bg-line-2/g)).toHaveLength(3)
  })
})
