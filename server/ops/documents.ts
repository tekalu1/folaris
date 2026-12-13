import type { DocumentEvidence } from '../../shared/types'
import { updateArtifact } from '../artifacts/store'

export async function publish(id: string, evidence?: DocumentEvidence) {
  await updateArtifact(
    id,
    'research',
    { tool: 'documents.read' },
    (current) => {
      const body = current ?? { queries: [], sources: [], facts: [] }
      if (evidence) return { ...body, evidence }
      const { evidence: _old, ...rest } = body
      return rest
    },
    { keepInputs: !evidence },
  )
}
