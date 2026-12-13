import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '../../lib/errors'
import {
  creditOf,
  licenseAllowed,
  openverseLicense,
  parseCommons,
  parseOpenverse,
  pickCandidates,
  plainText,
  queryTokens,
  searchPlan,
  webSearch,
  yearOf,
} from './web-search'
import { cropKept } from '../../lib/crop'

/* --------------------------------------------------------------- fixtures */

function commonsPage(
  id: string,
  over: {
    title?: string
    index?: number
    mime?: string
    width?: number
    height?: number
    license?: string
    restrictions?: string
    artist?: string
    date?: string
  } = {},
) {
  return {
    [id]: {
      title: over.title ?? `File:${id}.jpg`,
      index: over.index,
      imageinfo: [
        {
          mime: over.mime ?? 'image/jpeg',
          width: over.width ?? 4000,
          height: over.height ?? 3000,
          url: `https://upload.wikimedia.org/${id}.jpg`,
          thumburl: `https://thumb.wikimedia.org/${id}/1600px.jpg`,
          descriptionurl: `https://commons.wikimedia.org/wiki/File:${id}.jpg`,
          extmetadata: {
            ObjectName: { value: over.title ?? id },
            Artist: { value: over.artist ?? '<a href="/wiki/User:X">Ermell</a>' },
            LicenseShortName: { value: over.license ?? 'CC BY-SA 4.0' },
            ...(over.date ? { DateTimeOriginal: { value: over.date } } : {}),
            ...(over.restrictions ? { Restrictions: { value: over.restrictions } } : {}),
          },
        },
      ],
    },
  }
}

const openverseRow = (over: Record<string, unknown> = {}) => ({
  title: 'Tokyo Tower',
  creator: 'Chris',
  license: 'by-sa',
  license_version: '3.0',
  url: 'https://upload.wikimedia.org/tokyo.jpg',
  foreign_landing_url: 'https://commons.wikimedia.org/w/index.php?curid=1',
  filetype: 'jpg',
  width: 2482,
  height: 1797,
  ...over,
})

/** Replaces global fetch with a table of url-substring → response. */
function stubFetch(
  routes: { match: string; json?: unknown; bytes?: Buffer; type?: string; status?: number }[],
) {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(String(url))
    const route = routes.find((r) => String(url).includes(r.match))
    if (!route) return new Response('', { status: 404 })
    if (route.status && route.status >= 400) return new Response('', { status: route.status })
    if (route.bytes) {
      return new Response(new Uint8Array(route.bytes), {
        status: 200,
        headers: { 'content-type': route.type ?? 'image/jpeg' },
      })
    }
    return new Response(JSON.stringify(route.json ?? {}), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  })
  return calls
}

async function tmpOut(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-web-search-'))
  return path.join(dir, 'a.png')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

/* ------------------------------------------------------------------ units */

describe('licenseAllowed', () => {
  it('accepts public domain, CC0 and the two attribution licences', () => {
    for (const ok of ['Public domain', 'CC0', 'CC0 1.0', 'PDM 1.0', 'CC BY 4.0', 'CC BY-SA 3.0']) {
      expect(licenseAllowed(ok), ok).toBe(true)
    }
  })

  it('rejects non-commercial, no-derivatives, unknown and missing', () => {
    for (const no of ['CC BY-NC 4.0', 'CC BY-NC-SA 3.0', 'CC BY-ND 4.0', 'GFDL', 'Fair use', '', undefined]) {
      expect(licenseAllowed(no), String(no)).toBe(false)
    }
  })
})

describe('plainText', () => {
  it('strips the HTML Commons puts in its metadata', () => {
    expect(plainText('<a href="/wiki/User:X" title="t">Ermell</a>')).toBe('Ermell')
    expect(plainText('<span class="int-own-work">Own&nbsp;work</span>')).toBe('Own work')
  })
})

describe('parseCommons', () => {
  it('keeps allowed licences and drops everything else', () => {
    const out = parseCommons({
      query: {
        pages: {
          ...commonsPage('good', { license: 'CC BY-SA 4.0' }),
          ...commonsPage('nc', { license: 'CC BY-NC 4.0' }),
          ...commonsPage('unknown', { license: '' }),
          ...commonsPage('svg', { mime: 'image/svg+xml' }),
          ...commonsPage('gif', { mime: 'image/gif' }),
          ...commonsPage('trademark', { restrictions: 'trademarked' }),
        },
      },
    })
    expect(out.map((c) => c.title)).toEqual(['good'])
    expect(out[0]).toMatchObject({
      source: 'commons',
      author: 'Ermell',
      license: 'CC BY-SA 4.0',
      pageUrl: 'https://commons.wikimedia.org/wiki/File:good.jpg',
      // The 1600px thumbnail, not the 6 MB original.
      fileUrl: 'https://thumb.wikimedia.org/good/1600px.jpg',
    })
  })
})

describe('pickCandidates', () => {
  it('drops anything under 1000px on its long edge', () => {
    const small = parseCommons({
      query: { pages: { ...commonsPage('small', { width: 800, height: 600 }) } },
    })
    expect(small).toHaveLength(1)
    expect(pickCandidates(small)).toHaveLength(0)
  })

  it('measures the cut-off on the 9:16 crop, not on the file as it stands', () => {
    const wide = parseCommons({
      query: { pages: { ...commonsPage('wide', { width: 1200, height: 900 }) } },
    })
    expect(pickCandidates(wide)).toHaveLength(0)
    const tall = parseCommons({
      query: { pages: { ...commonsPage('tall', { width: 1200, height: 2000 }) } },
    })
    expect(pickCandidates(tall)).toHaveLength(1)
  })

  it('prefers the shape that survives the 9:16 crop over raw pixel count', () => {
    const list = parseCommons({
      query: {
        pages: {
          ...commonsPage('medium', { width: 2000, height: 1500, index: 1 }),
          ...commonsPage('huge', { width: 4000, height: 3000, index: 2 }),
          ...commonsPage('portrait', { width: 1500, height: 2000, index: 3 }),
        },
      },
    })
    // All three are past the 3 MP the frame can show, so size decides nothing;
    // the portrait one keeps 75% of itself under `object-fit: cover`, the two
    // 4:3 ones keep 42%, and between those the search's own order stands.
    expect(pickCandidates(list).map((c) => c.title)).toEqual(['portrait', 'medium', 'huge'])
  })

  it('drops a panorama that would be four fifths cropped away', () => {
    const list = parseCommons({
      query: {
        pages: {
          ...commonsPage('Sappaya-Sapasathan Pano', { width: 12000, height: 3000, index: 1 }),
          ...commonsPage('\u56fd\u4f1a\u8b70\u4e8b\u5802-National Diet Building', {
            width: 3000,
            height: 2400,
            index: 15,
          }),
        },
      },
    })
    // parliament first, because it was the biggest file mentioning the word.
    expect(pickCandidates(list, queryTokens('\u56fd\u4f1a\u8b70\u4e8b\u5802'))[0].title).toBe(
      '\u56fd\u4f1a\u8b70\u4e8b\u5802-National Diet Building',
    )
    // And even with nothing to match on, 4:1 is no longer a photograph of
    // anything once it is cut down to 9:16.
    expect(pickCandidates(list)[0].title).toBe('\u56fd\u4f1a\u8b70\u4e8b\u5802-National Diet Building')
  })

  it('demotes the poster, the woodcut and the logo below the photograph', () => {
    // of Health poster used to win — biggest, tallest — and ended up as the
    // background of a scene about raw chicken.
    const list = parseCommons({
      query: {
        pages: {
          ...commonsPage('Poster promoting food hygiene', {
            width: 2262, height: 3402, index: 4, license: 'CC BY 4.0', date: '1960s',
          }),
          ...commonsPage('Foodborne Illness Outbreak Investigation - Cambodia', {
            width: 4128, height: 2322, index: 2, license: 'CC BY 2.0', date: '2011-08-17',
          }),
          ...commonsPage('Chinese woodcut, illustrating food poisoning', {
            width: 2040, height: 2720, index: 6, license: 'CC BY 4.0', date: '1856',
          }),
          ...commonsPage('MC-foodsafetylawfirmlogo', {
            width: 2412, height: 1316, index: 18, license: 'CC BY-SA 3.0',
          }),
          ...commonsPage('SalmonellaNIAID', {
            width: 2100, height: 1761, index: 1, license: 'Public domain',
          }),
        },
      },
    })
    const tokens = queryTokens('raw chicken food poisoning')
    const order = pickCandidates(list, tokens).map((c) => c.title)
    expect(order.slice(0, 2).sort()).toEqual([
      'Foodborne Illness Outbreak Investigation - Cambodia',
      'SalmonellaNIAID',
    ])
    expect(order.indexOf('Poster promoting food hygiene')).toBeGreaterThan(1)
    expect(order.indexOf('Chinese woodcut, illustrating food poisoning')).toBeGreaterThan(1)
    expect(order.indexOf('MC-foodsafetylawfirmlogo')).toBeGreaterThan(1)
  })

  it('demotes a PNG map even when its title never says "map"', () => {
    // near-portrait, rank 7 — beat two photographs into a video about Kochi.
    const list = parseCommons({
      query: {
        pages: {
          ...commonsPage('Guillain-Barré syndrome outbreak in Peru from 2018-2020', {
            width: 2592, height: 2984, index: 7, mime: 'image/png',
          }),
          ...commonsPage('Portrait of a GBS support group founder', {
            width: 3960, height: 2640, index: 10,
          }),
          ...commonsPage('2022 Hemiksem GBS De Regenboog', {
            width: 6000, height: 4000, index: 11,
          }),
        },
      },
    })
    const tokens = queryTokens('\u9ad8\u77e5\u770c 2023\u5e74 \u30ae\u30e9\u30f3\u30d0\u30ec\u30fc\u75c7\u5019\u7fa4', 'Kochi Prefecture Japan map')
    const order = pickCandidates(list, tokens).map((c) => c.title)
    expect(order[0]).not.toContain('Peru')
    expect(order[order.length - 1]).toContain('Peru')
  })
})

describe('yearOf', () => {
  it('reads a year out of whatever Commons wrote in the date field', () => {
    expect(yearOf('1965')).toBe(1965)
    expect(yearOf('2011-08-17')).toBe(2011)
    expect(yearOf('circa 1856')).toBe(1856)
    expect(yearOf('', '1960s')).toBe(1960)
    expect(yearOf(undefined, '')).toBeUndefined()
    expect(yearOf('unknown')).toBeUndefined()
  })
})

describe('cropKept', () => {
  it('measures how much of a picture is left after the 9:16 crop', () => {
    expect(cropKept(1080, 1920)).toBeCloseTo(1, 3)
    expect(cropKept(1500, 2000)).toBeCloseTo(0.75, 3)
    expect(cropKept(4000, 3000)).toBeCloseTo(0.422, 3)
    expect(cropKept(12000, 3000)).toBeCloseTo(0.141, 3)
  })
})

describe('queryTokens', () => {
  it('cuts Japanese without a separator, and drops the two-letter English noise', () => {
    expect(queryTokens('\u6771\u4eac\u90fd\u5e81\u306e\u7a7a\u64ae').map((g) => g[0])).toEqual(['\u6771\u4eac\u90fd\u5e81', '\u7a7a\u64ae'])
    expect(queryTokens('\u6771\u4eac\u30bf\u30ef\u30fc', 'Tokyo Tower night').map((g) => g[0])).toEqual([
      '\u6771\u4eac',
      '\u30bf\u30ef\u30fc',
      'tokyo',
      'tower',
      'night',
    ])
    expect(queryTokens('Samsung foldable smartphone hands on').map((g) => g[0])).toEqual([
      'samsung',
      'foldable',
      'smartphone',
      'hands',
    ])
    expect(queryTokens('\u6d77 \u3068 \u7a7a')).toEqual([])
  })
})

describe('searchPlan', () => {
  it('throws the short search words, never the scene instruction', () => {
    const plan = searchPlan('\u30b5\u30e0\u30b9\u30f3\u306e\u6298\u308a\u305f\u305f\u307f\u30b9\u30de\u30fc\u30c8\u30d5\u30a9\u30f3\u3092\u624b\u306b\u6301\u3061\u753b\u9762\u306b\u8868\u793a\u3057\u305f\u5199\u771f', {
      en: 'Samsung Galaxy Z Fold',
      ja: '\u30b9\u30de\u30db \u6298\u308a\u305f\u305f\u307f',
    })
    expect(plan.map((s) => s.term)).toEqual([
      'Samsung Galaxy Z Fold',
      'Samsung Galaxy Z Fold',
      '\u30b9\u30de\u30db \u6298\u308a\u305f\u305f\u307f',
      '\u30b9\u30de\u30db \u6298\u308a\u305f\u305f\u307f',
    ])
    const urls = plan.map((s) => decodeURIComponent(s.url))
    expect(urls[0]).toContain('api.openverse.org')
    expect(urls[1]).toContain('commons.wikimedia.org')
    expect(urls[2]).toContain('gsrsearch=\u30b9\u30de\u30db+\u6298\u308a\u305f\u305f\u307f&')
    expect(plan.every((s) => !s.term.includes('\u5199\u771f'))).toBe(true)
  })

  it('asks with the instruction only when the scene has no search words at all', () => {
    const plan = searchPlan('\u6771\u4eac\u90fd\u5e81 \u7a7a\u64ae')
    expect(plan.map((s) => s.term)).toEqual(['\u6771\u4eac\u90fd\u5e81 \u7a7a\u64ae', '\u6771\u4eac\u90fd\u5e81 \u7a7a\u64ae'])
    expect(decodeURIComponent(plan[0].url)).toContain('commons.wikimedia.org')
    expect(decodeURIComponent(plan[1].url)).toContain('api.openverse.org')
  })

  it('does not ask twice when the Japanese and the English are the same', () => {
    expect(searchPlan('Tokyo Tower', { en: 'Tokyo Tower', ja: 'Tokyo Tower' }).map((s) => s.term)).toEqual([
      'Tokyo Tower',
      'Tokyo Tower',
    ])
  })
})

describe('parseOpenverse', () => {
  it('formats the licence and keeps only jpeg/png', () => {
    const out = parseOpenverse({
      results: [
        openverseRow(),
        openverseRow({ title: 'cc0', license: 'cc0', license_version: '1.0' }),
        openverseRow({ title: 'svg', filetype: 'svg', url: 'https://x/a.svg' }),
        openverseRow({ title: 'nc', license: 'by-nc', license_version: '4.0' }),
        openverseRow({ title: 'tiny', width: 400, height: 300 }),
      ],
    })
    expect(out.map((c) => [c.title, c.license])).toEqual([
      ['Tokyo Tower', 'CC BY-SA 3.0'],
      ['cc0', 'CC0 1.0'],
      ['tiny', 'CC BY-SA 3.0'],
    ])
    // The size floor belongs to the picker, not the parser.
    expect(pickCandidates(out).map((c) => c.title)).toEqual(['Tokyo Tower', 'cc0'])
    expect(out[0]).toMatchObject({
      source: 'openverse',
      author: 'Chris',
      pageUrl: 'https://commons.wikimedia.org/w/index.php?curid=1',
      fileUrl: 'https://upload.wikimedia.org/tokyo.jpg',
    })
  })

  it('maps the public-domain slugs', () => {
    expect(openverseLicense('pdm', '1.0')).toBe('Public domain')
    expect(openverseLicense('by', '4.0')).toBe('CC BY 4.0')
  })
})

describe('creditOf', () => {
  it('names the author, the licence and the page — CC BY requires it', () => {
    const [c] = parseCommons({ query: { pages: commonsPage('good') } })
    expect(creditOf(c)).toBe(
      'good / Ermell / CC BY-SA 4.0 / https://commons.wikimedia.org/wiki/File:good.jpg',
    )
  })
})

/* --------------------------------------------------------------- fetching */

describe('webSearch.fetchImage', () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(20_000, 7)])

  it('is always available — no CLI, no key', async () => {
    await expect(webSearch.available()).resolves.toBe(true)
  })

  it('downloads the best Commons hit and credits it', async () => {
    const calls = stubFetch([
      {
        match: 'commons.wikimedia.org/w/api.php',
        json: {
          query: {
            pages: {
              ...commonsPage('small-one', { width: 1200, height: 900 }),
              ...commonsPage('big-one', { width: 4000, height: 3000 }),
            },
          },
        },
      },
      { match: 'thumb.wikimedia.org', bytes: jpeg },
    ])
    const out = await tmpOut()

    const { credit } = await webSearch.fetchImage('\u6771\u4eac\u30bf\u30ef\u30fc', out)

    expect(credit).toContain('big-one')
    expect(credit).toContain('CC BY-SA 4.0')
    expect((await fs.stat(out)).size).toBe(jpeg.length)
    // The Japanese query goes to Commons verbatim, and Openverse is never asked.
    expect(calls[0]).toContain(encodeURIComponent('\u6771\u4eac\u30bf\u30ef\u30fc'))
    expect(calls.some((u) => u.includes('api.openverse.org'))).toBe(false)
  })

  it('asks Openverse first, with the short English search words', async () => {
    const calls = stubFetch([
      { match: 'api.openverse.org', json: { results: [openverseRow()] } },
      { match: 'upload.wikimedia.org/tokyo.jpg', bytes: jpeg },
    ])
    const out = await tmpOut()

    const { credit, pick } = await webSearch.fetchImage('\u6771\u4eac\u30bf\u30ef\u30fc\u3092\u898b\u4e0a\u3052\u305f\u5199\u771f', out, {
      en: 'tokyo tower',
    })

    expect(credit).toBe(
      'Tokyo Tower / Chris / CC BY-SA 3.0 / https://commons.wikimedia.org/w/index.php?curid=1',
    )
    expect(calls[0]).toContain('q=tokyo+tower')
    expect(calls.every((u) => !u.includes(encodeURIComponent('\u898b\u4e0a\u3052\u305f')))).toBe(true)
    expect(pick).toMatchObject({
      searched: 'tokyo tower',
      step: 1,
      rank: 1,
      amongst: 1,
      from: 'openverse',
      title: 'Tokyo Tower',
    })
    expect(pick?.score).toBeGreaterThan(0)
  })

  it('refuses a top-scoring photograph whose title never names the subject', async () => {
    stubFetch([
      {
        match: 'api.openverse.org',
        json: {
          results: [
            {
              ...openverseRow(),
              title: '2020s collage early version V2.3',
              url: 'https://upload.wikimedia.org/collage.jpg',
            },
          ],
        },
      },
      { match: 'commons.wikimedia.org/w/api.php', json: { batchcomplete: '' } },
      { match: 'upload.wikimedia.org', bytes: jpeg },
    ])

    await expect(
      webSearch.fetchImage('\u30b5\u30e0\u30b9\u30f3\u306e\u6298\u308a\u305f\u305f\u307f\u30b9\u30de\u30db\u306e\u5199\u771f', await tmpOut(), {
        en: 'Samsung Galaxy Z Fold',
      }),
    ).rejects.toThrow(/Match score 0\.000.*2020s collage/)
  })

  it('tries the next candidate when a download fails', async () => {
    const calls = stubFetch([
      {
        match: 'commons.wikimedia.org/w/api.php',
        json: {
          query: {
            pages: {
              ...commonsPage('broken', { width: 4000, height: 3000 }),
              ...commonsPage('fine', { width: 2000, height: 1500 }),
            },
          },
        },
      },
      { match: 'thumb.wikimedia.org/broken', status: 500 },
      { match: 'thumb.wikimedia.org/fine', bytes: jpeg },
    ])
    const out = await tmpOut()

    const { credit } = await webSearch.fetchImage('\u6771\u4eac\u30bf\u30ef\u30fc', out)

    expect(credit).toContain('fine')
    expect(calls.filter((u) => u.includes('thumb.wikimedia.org'))).toHaveLength(2)
  })

  it('does not take ancient pottery or a mug shot for a white mug', async () => {
    stubFetch([
      {
        match: 'api.openverse.org',
        json: {
          results: [
            openverseRow({
              title: 'Mesa Verde black-on-white mug, 1200-1300 AD, ceramic',
              url: 'https://upload.wikimedia.org/pottery.jpg',
            }),
            openverseRow({
              title: `A mug shot hangs on a white wall`,
              url: 'https://upload.wikimedia.org/mugshot.jpg',
            }),
            openverseRow({
              title: 'White ceramic mug on a desk',
              url: 'https://upload.wikimedia.org/mug.jpg',
            }),
          ],
        },
      },
      { match: 'upload.wikimedia.org/mug.jpg', bytes: jpeg },
    ])

    const { credit, pick } = await webSearch.fetchImage('\u767d\u3044\u30de\u30b0\u30ab\u30c3\u30d7\u3092\u673a\u306b\u7f6e\u3044\u305f\u5199\u771f', await tmpOut(), {
      en: 'white mug',
      theme: '\u8eab\u8fd1\u306a\u98df\u5668\u306e\u8a71',
    })

    expect(credit).toContain('White ceramic mug')
    expect(pick?.title).toBe('White ceramic mug on a desk')
  })

  it('still takes a plainly matching subject like a red bicycle', async () => {
    stubFetch([
      {
        match: 'api.openverse.org',
        json: {
          results: [
            openverseRow({
              title: 'Red bicycle parked by a wall',
              url: 'https://upload.wikimedia.org/bike.jpg',
            }),
          ],
        },
      },
      { match: 'upload.wikimedia.org/bike.jpg', bytes: jpeg },
    ])

    const { credit } = await webSearch.fetchImage('\u8d64\u3044\u81ea\u8ee2\u8eca', await tmpOut(), { en: 'red bicycle' })
    expect(credit).toContain('Red bicycle')
  })

  it('refuses a candidate that has only half of the words that decide the object', async () => {
    stubFetch([
      {
        match: 'api.openverse.org',
        json: {
          results: [
            openverseRow({ title: 'Black coffee mug', url: 'https://upload.wikimedia.org/black-mug.jpg' }),
          ],
        },
      },
      { match: 'commons.wikimedia.org/w/api.php', json: { batchcomplete: '' } },
    ])

    await expect(
      webSearch.fetchImage('\u767d\u3044\u30de\u30b0\u30ab\u30c3\u30d7', await tmpOut(), { en: 'white mug' }),
    ).rejects.toThrow(/Match score 0\.500.*Black coffee mug/)
  })

  it('reports no_result when nothing passes the filters', async () => {
    stubFetch([
      {
        match: 'commons.wikimedia.org/w/api.php',
        json: { query: { pages: commonsPage('nc', { license: 'CC BY-NC 4.0' }) } },
      },
      { match: 'api.openverse.org', json: { results: [] } },
    ])

    await expect(webSearch.fetchImage('\u5b58\u5728\u3057\u306a\u3044\u4f55\u304b', await tmpOut())).rejects.toMatchObject({
      code: 'no_result',
      status: 404,
    })
    await expect(webSearch.fetchImage('\u5b58\u5728\u3057\u306a\u3044\u4f55\u304b', await tmpOut())).rejects.toBeInstanceOf(
      AppError,
    )
  })

  it('survives a source that is down', async () => {
    stubFetch([
      { match: 'commons.wikimedia.org/w/api.php', status: 503 },
      { match: 'api.openverse.org', json: { results: [openverseRow()] } },
      { match: 'upload.wikimedia.org/tokyo.jpg', bytes: jpeg },
    ])

    await expect(webSearch.fetchImage('\u6771\u4eac\u30bf\u30ef\u30fc', await tmpOut())).resolves.toMatchObject({
      credit: expect.stringContaining('Tokyo Tower'),
    })
  })
})
