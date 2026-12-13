import { referenceScript } from '../shared/reference-script'
import type { Reference, ReferenceUse } from '../shared/types'
import { AppError } from './lib/errors'

export interface PolicyAnswer {
  refId: string
  policyId: string
  lines?: number[]
  reason?: string
}

export function resolveUses(refs: Reference[], answers: PolicyAnswer[], lines: string[][]): ReferenceUse[] {
  const pending = new Set(answers)
  const uses: ReferenceUse[] = []
  for (const ref of refs) {
    for (const policy of ref.policies ?? []) {
      const answer = answers.find(a => a.refId === ref.id && a.policyId === policy.id)
      const invalid = () => new AppError('bad_policy', `Reference ${ref.id} plan ${policy.id} requires one sentence number or skip reason.`)
      if (!answer || !pending.delete(answer)) throw invalid()
      const reason = answer.reason?.trim()
      const ids = new Set<string>()
      if (answer.lines !== undefined) {
        if (!answer.lines.length || answer.reason !== undefined) throw invalid()
        for (const n of answer.lines) {
          const line = lines[n - 1]
          if (!Number.isInteger(n) || !line?.length) throw invalid()
          for (const id of line) ids.add(id)
        }
      } else if (!reason) throw invalid()
      uses.push({
        refId: ref.id, policyId: policy.id, instruction: policy.instruction,
        target: policy.target, sourceSceneIds: policy.sourceSceneIds,
        outcome: reason ? { reason } : { sentenceIds: [...ids] },
      })
    }
  }
  if (pending.size || answers.length !== uses.length) throw new AppError('bad_policy', 'Duplicate or missing usage plan.')
  return uses
}

export function scriptGuide(ref: Reference) {
  let end = 0
  return referenceScript(ref).scenes.map(scene => ({
    id: scene.id,
    parts: scene.parts.map(part => {
      const pauseSec = Math.max(0, part.startSec - end)
      end = part.endSec
      return {
        pauseSec, durationSec: part.endSec - part.startSec,
        role: part.role, development: part.development, speech: part.speech,
        captions: part.captions.map(c => c.text),
        visuals: part.visuals.map(({ description, motion }) => ({ description, motion })),
        music: part.music, soundEffects: part.soundEffects,
      }
    }),
  }))
}
