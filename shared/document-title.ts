export const untitledDocument = 'Untitled document project'

function book(name: string) {
  const stem = name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  const match = /^(.+?)[,\s]+((?:18|19|20)\d{2})$/.exec(stem)
  const raw = match?.[1] ?? stem
  const title = match && /^aa$/i.test(raw)
    ? 'Astronautics and Aeronautics'
    : raw.replace(/\b[a-z][a-z]*\b/g, (word, index) => {
        if (/^(nasa|rcm|pdf)$/i.test(word)) return word.toUpperCase()
        if (index && /^(and|of|the|for|in)$/.test(word)) return word
        return word[0].toUpperCase() + word.slice(1)
      })
  return { title, year: match?.[2] }
}

/**
 * One document's name as a reader would say it, for the tags on its pages and on the bundle:
 * `aa-1971.pdf` → `Astronautics and Aeronautics 1971`, `nasa_history_report.pdf` → `NASA History Report`.
 * The same reading as the project title, so the two never name a volume differently.
 */
export function volumeTitle(name: string): string {
  const { title, year } = book(name.replace(/\.[a-z0-9]{1,5}$/i, '.pdf'))
  return (year ? `${title} ${year}` : title) || name
}

// Keep the brief unchanged so adding/removing volumes can update an automatic title.
export function documentTitle(title: string, documents: readonly { name: string }[]): string {
  if (title.trim() && title !== untitledDocument) return title
  const books = documents.map(doc => book(doc.name)).filter(item => item.title)
  if (!books.length) return title.trim() || untitledDocument
  const first = books[0]
  if (books.every(item => item.title.toLowerCase() === first.title.toLowerCase() && item.year)) {
    const years = books.map(item => item.year).sort()
    const range = years[0] === years.at(-1) ? years[0] : years[0] + '–' + years.at(-1)
    return first.title + ', ' + range
  }
  const label = first.year ? first.title + ', ' + first.year : first.title
  return books.length === 1 ? label : label + ' + ' + (books.length - 1) + ' more'
}
