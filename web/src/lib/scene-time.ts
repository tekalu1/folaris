
export function sceneStarts(frames: number[]): number[] {
  const out = [0]
  for (const f of frames) out.push(out[out.length - 1] + f)
  return out
}

export function sceneAt(starts: number[], frame: number): number {
  const n = starts.length - 1
  if (n <= 0) return 0
  for (let i = 0; i < n; i++) if (frame < starts[i + 1]) return Math.max(0, i)
  return n - 1
}
