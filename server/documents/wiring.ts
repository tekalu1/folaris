import { fakes } from './fakes'
import { createPipeline, type Parts } from './pipeline'
import { extractPdf } from './extract'
import { locateQuotes } from './verify'
import { renderPage } from './page-image'
import { estimateTokens, readBundle } from './read'
import { checkFindings } from './check'
import { usePageRenderer } from '../providers/image/page'

const real: Parts = { extractPdf, locateQuotes, renderPage, estimateTokens, readBundle, checkFindings }
const live = process.env.SUBQ_API_KEY && process.env.FOLARIS_FAKE !== '1'
usePageRenderer(live ? renderPage : fakes.renderPage)
export const documents = live ? createPipeline(real) : createPipeline(fakes, 'fake')
