import { useEffect, useState } from 'react'
import { elapsedSeconds } from './format'

export function useElapsed(startedAt?: string): number | null {
  const [sec, setSec] = useState(() => (startedAt ? elapsedSeconds(startedAt) : 0))
  useEffect(() => {
    if (!startedAt) return
    setSec(elapsedSeconds(startedAt))
    const timer = setInterval(() => setSec(elapsedSeconds(startedAt)), 1000)
    return () => clearInterval(timer)
  }, [startedAt])
  return startedAt ? sec : null
}
