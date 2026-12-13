import { expect, it } from 'vitest'
import { documentTitle, untitledDocument, volumeTitle } from './document-title'

const books = [{ name: 'aa-1971.pdf' }, { name: 'aa-1963.pdf' }, { name: 'aa-1968.pdf' }]

it('derives a readable title without renaming a user project', () => {
  expect(documentTitle('', [{ name: 'nasa-rcm-guide-2008.PDF' }])).toBe('NASA RCM Guide, 2008')
  expect(documentTitle('My Apollo notes', books)).toBe('My Apollo notes')
  expect(documentTitle(untitledDocument, [])).toBe(untitledDocument)
})

it('orders volume years and falls back to the first book for mixed collections', () => {
  expect(documentTitle(untitledDocument, books)).toBe('Astronautics and Aeronautics, 1963–1971')
  expect(documentTitle(' ', [{ name: 'Annual_Report_2022.pdf' }, { name: 'annual-report-2024.pdf' }])).toBe('Annual Report, 2022–2024')
  expect(documentTitle('', [{ name: 'flight-log.pdf' }, ...books])).toBe('Flight Log + 3 more')
})

it('names one volume the way the project title reads it', () => {
  expect(volumeTitle('aa-1963.pdf')).toBe('Astronautics and Aeronautics 1963')
  expect(volumeTitle('nasa-rcm-guide-2008.PDF')).toBe('NASA RCM Guide 2008')
  expect(volumeTitle('Flight Log.pdf')).toBe('Flight Log')
  expect(volumeTitle('.pdf')).toBe('.pdf')
})
