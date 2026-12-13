import type { DocumentEvidence, Citation } from '../../../shared/types'

// Synthetic evidence for script tests. These lines are paraphrases, not source quotations.
const rows: [number, number, string][] = [
  [1969,310,"Exposure lasted 10 to 150 million years on the lunar surface. The igneous rocks crystallized 3 to 4 billion years ago."],
  [1971,267,"Researchers estimated the Genesis rock from Apollo 15 to be 4.15 billion years old."],
  [1963,126,"In 78 days the satellite delivered more than 19,000 usable cloud-cover photographs."],
  [1969,422,"NASA rated the Tiros system a success in its mission to observe clouds worldwide every day."],
  [1964,45,"A shared struggle against the hostile environment of space could bring people together."],
  [1971,351,"The delegates discussed compatible hardware and a possible joint American-Soviet mission at their third session."],
]
const sources: Citation[] = rows.map(([year, page, quote], i) => ({
  id: 'q' + i, docId: 'AA' + year, page, quote, verified: true,
  pageHash: '0'.repeat(64), start: 0, end: quote.length,
  boxes: [{ x: 0, y: 0, width: 1, height: 0.1 }],
}))

export const nasa: DocumentEvidence = {
  documents: [...new Set(sources.map(s => s.docId))].map(docId => ({
    docId, attachmentId: docId, name: docId, pageCount: 600, hash: '0'.repeat(64), extractorVersion: 'fixture',
  })),
  reading: { status: 'verified', requests: 1, successes: 1, reused: true, version: '0'.repeat(64),
    question: '', model: 'subq-savant-1.4', promptVersion: 'trial', startedAt: '2026-12-13T00:00:00Z',
    elapsedMs: 420000, inputTokens: 3733616, pages: 4824 },
  sources,
  facts: [
    'The estimated age of the Genesis rock exceeds the earlier reported crystallization ages of lunar igneous rocks.',
    'Cloud photography over a short lifetime contrasts with the goal of systematic daily worldwide observations.',
    'Calls for cooperation against a hostile space environment were followed by talks on hardware compatibility and a possible joint mission.',
  ].map((text, i) => ({
    id: 'f' + i, text, unverified: false, sourceIds: ['q' + i*2, 'q' + (i*2+1)],
    reasoning: text, premises: sources.slice(i*2,i*2+2).map(s => ({sourceId:s.id,supports:s.quote})), exceptions: [],
  })),
}
