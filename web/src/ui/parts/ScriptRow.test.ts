import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SceneRow } from './ScriptRow'

const draw = (props: { picture?: string; videoSrc?: string; video?: boolean }) =>
  renderToStaticMarkup(
    createElement(SceneRow, {
      ...props,
      name: 'Scenes 1',
      time: '0:00–0:03',
      current: false,
      compact: false,
      onSelect: () => undefined,
    }),
  )

describe('SceneRow', () => {
  it("uses video previews", () => {
    const html = draw({ videoSrc: '/api/projects/p/files/assets/b2.mp4', video: true })
    expect(html).toContain('<video')
    expect(html).toContain('src="/api/projects/p/files/assets/b2.mp4"')
    expect(html).not.toContain('?w=')
    expect(html).not.toContain('<img')
  })

  it("uses image thumbnails", () => {
    const html = draw({ picture: '/api/projects/p/thumb/assets/b1.png?w=256' })
    expect(html).toContain('<img')
    expect(html).toContain('src="/api/projects/p/thumb/assets/b1.png?w=256"')
    expect(html).not.toContain('<video')
  })

  it("falls back for missing media", () => {
    const html = draw({})
    expect(html).not.toContain('<video')
    expect(html).not.toContain('<img')
  })
})
