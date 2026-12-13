import { useEffect, useState } from 'react'


const BINS = 240
export interface Wave {
  peaks: number[]
  duration: number
}
const cache = new Map<string, Promise<Wave | null>>()

async function decode(url: string): Promise<Wave | null> {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const ctx = new OfflineAudioContext(1, 1, 44100)
    const buffer = await ctx.decodeAudioData(await res.arrayBuffer())
    const data = buffer.getChannelData(0)
    const size = Math.max(1, Math.floor(data.length / BINS))
    const peaks: number[] = []
    for (let i = 0; i < BINS; i++) {
      let max = 0
      for (let j = i * size; j < Math.min(data.length, (i + 1) * size); j += 8) max = Math.max(max, Math.abs(data[j]))
      peaks.push(max)
    }
    const top = Math.max(...peaks, 1e-6)
    return { peaks: peaks.map((p) => Math.max(0.08, p / top)), duration: buffer.duration }
  } catch {
    return null
  }
}

function loadWaveform(url: string): Promise<Wave | null> {
  let found = cache.get(url)
  if (!found) {
    found = decode(url)
    cache.set(url, found)
  }
  return found
}

export function useWaveform(url: string | undefined): Wave | null {
  const [wave, setWave] = useState<Wave | null>(null)
  useEffect(() => {
    setWave(null)
    if (!url) return
    let alive = true
    void loadWaveform(url).then((w) => {
      if (alive) setWave(w)
    })
    return () => {
      alive = false
    }
  }, [url])
  return wave
}

export function resample(peaks: number[], n: number, offset = 0): number[] {
  if (peaks.length === 0) return Array.from({ length: n }, () => 0.1)
  return Array.from({ length: n }, (_, i) => peaks[(offset + Math.floor((i * peaks.length) / n)) % peaks.length])
}

export function pseudoWave(n: number, seed: string): number[] {
  let h = 0
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0
  const s = (h % 97) / 10
  return Array.from({ length: n }, (_, i) => {
    const v = Math.abs(Math.sin(i * 0.9 + s) * 0.6 + Math.sin(i * 0.23 + s * 3) * 0.4)
    const env = 0.55 + 0.45 * Math.sin((i / n) * Math.PI * 2.2 + s) ** 2
    return Math.max(0.12, Math.min(1, v * env + 0.08))
  })
}
