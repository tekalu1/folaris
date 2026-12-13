import type { ResearchBody } from '../../../shared/types'
import type { ResearchProvider, ResearchRequest } from './index'

/**
 * The keyless stand-in: two sources and three facts, with the theme dropped
 * into them. It exists so the whole flow — research → script with fact ids →
 * beats → video — can be walked, and tested, without a key or a bill.
 */
export const mockResearch: ResearchProvider = {
  name: 'mock',
  model: 'mock',

  async run(request: ResearchRequest): Promise<ResearchBody> {
    const theme = request.theme.trim().replace(/[。、\n]+$/u, '') || 'This topic'
    const fetchedAt = new Date().toISOString()
    return {
      queries: request.queries?.filter((q) => q.trim()) ?? [theme, `${theme} statistics`],
      sources: [
        {
          id: 'src1',
          url: 'https://example.org/report',
          title: `${theme} study (sample)`,
          domain: 'example.org',
          fetchedAt,
          excerpt: `${theme} public excerpt (sample).`,
        },
        {
          id: 'src2',
          url: 'https://example.net/guide',
          title: `${theme} guide (sample)`,
          domain: 'example.net',
          fetchedAt,
          excerpt: `${theme} overview (sample).`,
        },
      ],
      facts: [
        { id: 'f1', text: `${theme} is documented in public records.`, sourceIds: ['src1'] },
        { id: 'f2', text: `${theme} has several approaches.`, sourceIds: ['src2'] },
        {
          id: 'f3',
          text: `${theme} has documented case histories.`,
          sourceIds: ['src1', 'src2'],
        },
      ],
    }
  },
}
