
const WORD = /[\p{Script=Han}\p{Script=Katakana}\u30fc\u3005A-Za-z]+/gu

const PLAIN = /^(?:\u5834\u5408|\u4ee5\u4e0a|\u4ee5\u4e0b|\u4ee5\u5185|\u4ee5\u5916|\u4ee5\u524d|\u4ee5\u964d|\u4eca\u56de|\u4eca\u65e5|\u660e\u65e5|\u6628\u65e5|\u4e00\u3064|\u4e8c\u3064|\u4e09\u3064|\u50be\u5411|\u76ee\u5b89|\u610f\u5473|\u7406\u7531|\u5927\u4e08\u592b|\u5341\u5206|\u5fc5\u8981|\u53ef\u80fd|\u65b9\u6cd5|\u81ea\u5206|\u5168\u90e8|\u6700\u521d|\u6700\u5f8c)$/u

const OKURIGANA = /^[\u307f\u308b\u304f\u3044\u3046\u3064\u3050\u3076\u3080\u306c]$/

function isPicturable(word: string): boolean {
  if (PLAIN.test(word)) return false
  return word.length >= 2
}

function words(text: string): { text: string; start: number; end: number }[] {
  const out: { text: string; start: number; end: number }[] = []
  for (const m of text.matchAll(WORD)) out.push({ text: m[0], start: m.index!, end: m.index! + m[0].length })
  return out
}

export function subjectSuggestions(...texts: (string | undefined)[]): string[] {
  const found: { text: string; score: number }[] = []
  for (const source of texts) {
    const text = (source ?? '').replace(/[\s　]+/g, '')
    if (!text) continue
    const list = words(text)
    for (let i = 0; i < list.length; i++) {
      const w = list[i]
      const next = list[i + 1]
      if (next && next.start === w.end + 1 && /\u306e/u.test(text[w.end])) {
        const phrase = text.slice(w.start, next.end)
        if (phrase.length <= 12) {
          found.push({ text: phrase, score: 3 + phrase.length / 100 })
          i += 1
          continue
        }
      }
      if (OKURIGANA.test(text.slice(w.end, w.end + 1))) continue
      if (isPicturable(w.text) && w.text.length <= 12) found.push({ text: w.text, score: 1 + w.text.length / 100 })
    }
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const c of found.sort((a, b) => b.score - a.score)) {
    if (seen.has(c.text) || out.some((o) => o.includes(c.text) || c.text.includes(o))) continue
    seen.add(c.text)
    out.push(c.text)
    if (out.length === 3) break
  }
  return out
}

const JOIN = '、'
const SPLIT = /[、,，]/
const KEEP = /([、,，])/

function chunksOf(text: string): string[] {
  return text.split(SPLIT).map((c) => c.trim()).filter(Boolean)
}

export function subjectOn(text: string, subject: string): boolean {
  return chunksOf(text).includes(subject)
}

export function toggleSubject(text: string, subject: string): string {
  const base = text.trim()
  const parts = base.split(KEEP)
  const at = parts.findIndex((c, i) => i % 2 === 0 && c.trim() === subject)
  if (at < 0) return base ? `${base}${JOIN}${subject}` : subject
  parts.splice(at > 0 && at === parts.length - 1 ? at - 1 : at, 2)
  return parts.join('').trim()
}
