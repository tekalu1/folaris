export interface Segment {
  startSec: number
  endSec: number
}

const WINDOW_SEC = 240

export function referenceSegments(durationSec: number): Segment[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > Number.MAX_SAFE_INTEGER) {
    throw new RangeError('Check video duration.')
  }
  const segments: Segment[] = []
  for (let startSec = 0; startSec < durationSec; startSec += WINDOW_SEC) {
    segments.push({startSec, endSec: Math.min(startSec + WINDOW_SEC, durationSec)})
  }
  return segments
}

export function checkCoverage(target: Segment, parts: readonly Segment[]) {
  let cursor = target.startSec
  for (const {startSec, endSec} of parts) {
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) return 'invalid_time'
    if (startSec < target.startSec || endSec > target.endSec) return 'outside'
    if (startSec !== cursor) return startSec < cursor ? 'overlap' : 'gap'
    cursor = endSec
  }
  return cursor === target.endSec ? undefined : 'gap'
}
