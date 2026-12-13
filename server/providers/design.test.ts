import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { designWords, forgetDesignPages, hubCandidates, searchDesign } from './design'


function card(id: number, title: string, demo: string, tags: string[]): string {
  return `
<article id="post-${id}" class="demo-card">
  <div class="demo-card__thumb">
  <a class="demo-card__thumb-img demo-card__thumb-img--has-video" href="${demo}" target="_blank">
    <video class="demo-card-video" poster="https://tympanus.net/codrops/wp-content/uploads/2026/11/${id}_cover-400x300.jpg" muted loop></video>
    <img width="400" height="300" src="https://tympanus.net/codrops/wp-content/uploads/2026/11/${id}_cover-400x300.jpg?x1" alt="" />
  </a>
  <div class="demo-card__cover"><h2>${title}</h2>
    <div class="demo-card__links"><a class="icon icon--code" href="https://github.com/someone/${id}"></a></div>
  </div></div>
  <div class="demo-card__meta"><time class="demo-card__date">Nov 25, 2026</time> by <a class='demo-card__author' href='https://tympanus.net/codrops/hub/author/someone'>Someone</a></div>
  <div class="demo-card__tags">${tags.map((t) => `<a href="https://tympanus.net/codrops/hub/tag/${t.toLowerCase().replace(/[^a-z0-9]+/g, '-')}">${t}</a>`).join('')}</div>
</article>`
}

const TOP = `<html><body><div class="demo-grid">
${card(1, 'Record Player', 'https://vinyl.example.app/', ['audio', 'retro', 'WebGL'])}
${card(2, 'Kinetic Typography &amp; Scroll', 'https://type.example.app/', ['typography', 'scroll', 'GSAP'])}
${card(3, 'Fluid Particles', 'https://tympanus.net/Demos/Fluid/', ['particles', 'three.js'])}
${card(4, 'Record Player', 'https://vinyl.example.app/', ['audio'])}
<article class="demo-card"><h2>No link</h2></article>
</div></body></html>`

const RETRO = `<html><body>${card(9, 'Pixel Dither', 'https://dither.example.app/', ['canvas', 'Dithering', 'retro'])}${card(1, 'Record Player', 'https://vinyl.example.app/', ['audio', 'retro'])}</body></html>`

const fetched: string[] = []
const answers = new Map<string, { status: number; body: string }>()

beforeEach(() => {
  forgetDesignPages()
  fetched.length = 0
  answers.clear()
  answers.set('https://tympanus.net/codrops/hub/', { status: 200, body: TOP })
  answers.set('https://tympanus.net/codrops/hub/tag/retro', { status: 200, body: RETRO })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    fetched.push(url)
    expect(new Headers(init?.headers).get('User-Agent')).toMatch(/^Folaris-RefFinder\//)
    const answer = answers.get(url) ?? { status: 404, body: 'not found' }
    return new Response(answer.body, { status: answer.status })
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("Codrops hub", () => {
  it("extracts titles and links", () => {
    const items = hubCandidates(TOP)
    expect(items.map((i) => i.title)).toEqual(['Record Player', 'Kinetic Typography & Scroll', 'Fluid Particles'])
    expect(items[0]).toEqual({
      title: 'Record Player',
      url: 'https://vinyl.example.app/',
      preview: 'https://tympanus.net/codrops/wp-content/uploads/2026/11/1_cover-400x300.jpg',
      tags: ['audio', 'retro', 'webgl'],
      host: 'tympanus.net/codrops/hub',
    })
    expect(items[2]!.tags).toEqual(['particles', 'three-js', 'three.js'])
  })

  it("matches alphanumeric terms", () => {
    expect(designWords('\u671d\u306e\u6563\u6b69 Typography scroll 3D')).toEqual(['typography', 'scroll', '3d'])
    expect(designWords('\u9759\u304b \u843d\u3061\u7740\u3044\u305f')).toEqual([])
  })
})

describe("keyword search", () => {
  it("ranks by matching terms", async () => {
    const found = await searchDesign(['retro', 'dithering'])
    expect(found.map((f) => f.title)).toEqual(['Pixel Dither', 'Record Player'])
    expect(fetched).toEqual(['https://tympanus.net/codrops/hub/', 'https://tympanus.net/codrops/hub/tag/retro'])
  })

  it("caches fetched pages", async () => {
    await searchDesign(['retro'])
    await searchDesign(['retro', 'audio'])
    expect(fetched).toHaveLength(2)
  })

  it("handles missing tag pages", async () => {
    const found = await searchDesign(['typography'])
    expect(found.map((f) => f.title)).toEqual(['Kinetic Typography & Scroll'])
    await searchDesign(['typography'])
    expect(fetched).toEqual(['https://tympanus.net/codrops/hub/', 'https://tympanus.net/codrops/hub/tag/typography'])
  })

  it("skips empty queries", async () => {
    expect(await searchDesign([])).toEqual([])
    expect(fetched).toEqual([])
  })

  it("returns no unrelated cards", async () => {
    expect(await searchDesign(['nothing-like-this'])).toEqual([])
  })

  it("propagates listing errors", async () => {
    answers.set('https://tympanus.net/codrops/hub/', { status: 403, body: 'challenge' })
    await expect(searchDesign(['retro'])).rejects.toThrow(/403/)
  })
})
