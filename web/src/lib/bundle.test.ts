import { describe, expect, it } from 'vitest'
import type { DocumentEntry, DocumentsView } from '@shared/types'
import { TOKEN_LIMIT, compactNumber, fullNumber, hasVerifiedFindings, minutesSeconds, readBlockOf, usageLevelOf } from './bundle'

const doc = (status: DocumentEntry['status']): DocumentEntry => ({ attachmentId: 'a', docId: 'd', name: 'a.pdf', status, done: 1, total: 2 })
const view = (over: Partial<DocumentsView> = {}): DocumentsView => ({
  mode: 'fake',
  documents: [doc('ready')],
  pages: 2,
  estimatedTokens: 100,
  reading: { status: 'ready', version: 'v' },
  dropped: [],
  stale: false,
  ...over,
})

describe('the bundle numbers', () => {
  it('turns the meter orange near the one-request limit and red over it', () => {
    expect(usageLevelOf(0)).toBe('ok')
    expect(usageLevelOf(TOKEN_LIMIT * 0.8)).toBe('near')
    expect(usageLevelOf(TOKEN_LIMIT)).toBe('near')
    expect(usageLevelOf(TOKEN_LIMIT + 1)).toBe('full')
  })

  it('writes big numbers short and measured numbers in full', () => {
    expect(compactNumber(3_733_616, 'en')).toBe('3.7M')
    expect(fullNumber(3_733_616, 'en')).toBe('3,733,616')
    expect(minutesSeconds(420_000)).toEqual({ m: 7, s: 0 })
    expect(minutesSeconds(61_400)).toEqual({ m: 1, s: 1 })
  })
})

describe('when the bundle can be read', () => {
  it('reads only a whole, extracted bundle within the limit', () => {
    expect(readBlockOf(null, false)).toBe('none')
    expect(readBlockOf(view({ documents: [] }), false)).toBe('none')
    expect(readBlockOf(view({ documents: [] }), true)).toBe('uploading')
    expect(readBlockOf(view(), true)).toBe('uploading')
    expect(readBlockOf(view({ documents: [doc('ready'), doc('extracting')] }), false)).toBe('extracting')
    expect(readBlockOf(view({ documents: [doc('failed')] }), false)).toBe('failed')
    expect(readBlockOf(view({ estimatedTokens: TOKEN_LIMIT + 1 }), false)).toBe('over')
    expect(readBlockOf(view(), false)).toBeNull()
  })

  it('does not start a second reading while one is running', () => {
    const reading = { status: 'reading' as const, requests: 1 as const, version: 'v', question: '', model: 'm', promptVersion: 'p', startedAt: '', elapsedMs: 0, inputTokens: null, pages: 2 }
    expect(readBlockOf(view({ reading }), false)).toBe('reading')
    expect(readBlockOf(view({ reading: { ...reading, status: 'verifying' } }), false)).toBe('reading')
  })

  it('writes a script only from current verified findings', () => {
    expect(hasVerifiedFindings(view())).toBe(false)
    const evidence = { facts: [{}] } as unknown as DocumentsView['evidence']
    expect(hasVerifiedFindings(view({ evidence }))).toBe(true)
    expect(hasVerifiedFindings(view({ evidence, stale: true }))).toBe(false)
    expect(hasVerifiedFindings(view({ evidence: { facts: [] } as unknown as DocumentsView['evidence'] }))).toBe(false)
  })
})
