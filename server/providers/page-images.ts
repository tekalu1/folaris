import type { MediaCandidate } from '../../shared/types'

export function sourceUrls(text: string): string[] {
  return [...new Set((text.match(/https?:\/\/[^\s<>「」『』"）)]+/g) ?? []).map(s => s.replace(/[。、,]+$/, '')))].slice(0, 5)
}

function decode(text: string): string {
  return text.replace(/&(?:amp|quot|apos|lt|gt);|&#(?:x[0-9a-f]+|\d+);/gi, value => {
    if (value.startsWith('&#')) {
      const n = value[2].toLowerCase() === 'x' ? parseInt(value.slice(3), 16) : parseInt(value.slice(2), 10)
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
    }
    return ({'&amp;':'&','&quot;':'"','&apos;':"'",'&lt;':'<','&gt;':'>'} as Record<string,string>)[value.toLowerCase()] ?? value
  })
}

function attributes(tag: string): Record<string, string> {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map(m => [m[1].toLowerCase(), decode(m[2] ?? m[3] ?? m[4])]))
}

/** Read actual image addresses from a supplied page; never search for a substitute business. */
export function pageImages(html: string, pageUrl: string): Omit<MediaCandidate, 'id'>[] {
  const out: Omit<MediaCandidate, 'id'>[] = []
  const tags = [...html.matchAll(/<(?:meta|img)\b[^>]*>/gi)].map(m => ({tag:m[0], a:attributes(m[0])}))
  const title = tags.find(x => x.a.property === 'og:title')?.a.content || decode(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? '') || 'Selected page'
  const tabelog = new URL(pageUrl).hostname === 'tabelog.com'
  const add = (raw: string | undefined, label: string) => {
    if (!raw) return
    try {
      const url = new URL(raw, pageUrl)
      if (!['http:', 'https:'].includes(url.protocol)) return
      if (tabelog && !url.pathname.includes('/restaurant/images/')) return
      if (/\.(svg|gif)(?:$|\?)/i.test(url.href)) return
      // The page often includes a large photo and small thumbnails of that same photo.
      const identity = (u: string) => new URL(u).pathname.replace(/\/resize\/[^/]+\//, '/').replace(/\d+x\d+_square_/, '')
      if (out.some(x => identity(x.url) === identity(url.href))) return
      out.push({kind:'image', title:label || title, url:url.href, previewUrl:url.href, sourceUrl:pageUrl, license:'Page image', unrestricted:true})
    } catch { /* Ignore invalid or non-network images. */ }
  }
  for (const {tag,a} of tags) {
    if (!/^<img/i.test(tag)) continue
    if ((a.width && Number(a.width) < 200) || (a.height && Number(a.height) < 150)) continue
    if (/logo|icon|banner|avatar|tracking|spacer/i.test(`${a.class} ${a.alt} ${a.src}`)) continue
    const srcset = a['data-srcset'] || a.srcset
    const largest = srcset?.split(',').map(s => s.trim().split(/\s+/)).sort((a,b)=>parseFloat(b[1]||'0')-parseFloat(a[1]||'0'))[0]?.[0]
    add(largest || a['data-original'] || a['data-lazy-src'] || a['data-src'] || a.src, a.alt || title)
  }
  for (const {a} of tags) if (a.property === 'og:image' || a.name === 'twitter:image') add(a.content, title)
  return out.slice(0, 32)
}
