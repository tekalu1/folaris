export function studioOnlyOp(opId: string, input: Record<string, unknown>): boolean {
  if (opId.startsWith('tracks.') && opId !== 'tracks.list') return true
  if (['clips.add', 'clips.set', 'clips.edit', 'clips.remove', 'clips.move'].includes(opId)) return true
  if (opId === 'beats.set') {
    return input.cues !== undefined || (Array.isArray(input.beats) && input.beats.some(beat => beat.keys !== undefined))
  }
  if (opId === 'beats.use_candidate') return input.picture === false
  return ['format.set', 'music.set_cues', 'music.cue', 'music.delete'].includes(opId)
}
