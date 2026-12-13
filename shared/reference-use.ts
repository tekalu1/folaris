import type { BeatSpec, Reference, ReferenceUse, ScriptSentence } from './types'

export function currentUses(uses: ReferenceUse[], sentences: ScriptSentence[], beats: BeatSpec[] = []): ReferenceUse[] {
  const ids = new Set(sentences.map(s => s.id))
  const linked = new Set(beats.map(b => b.sentenceId))
  return uses.map(use => {
    if (!('sentenceIds' in use.outcome)) return use
    const sentenceIds = use.outcome.sentenceIds.filter(id => ids.has(id) && (!beats.length || linked.has(id)))
    return { ...use, outcome: sentenceIds.length ? { sentenceIds } : { removed: true } }
  })
}

export function matchingUses(refs: Reference[], uses: ReferenceUse[]) {
  return uses.filter(use => {
    const ref = refs.find(r => r.id === use.refId)
    const policy = ref?.policies?.find(p => p.id === use.policyId)
    return policy && policy.instruction === use.instruction && policy.target === use.target &&
      policy.sourceSceneIds.length === use.sourceSceneIds.length &&
      policy.sourceSceneIds.every((id, i) => id === use.sourceSceneIds[i])
  })
}
