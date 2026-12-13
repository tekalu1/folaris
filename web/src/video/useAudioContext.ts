import { useEffect, useState } from 'react'

export function useAudioContext(): AudioContext | null {
  const [ctx, setCtx] = useState<AudioContext | null>(null)
  useEffect(() => {
    const created = new AudioContext()
    setCtx(created)
    return () => {
      setCtx(null)
      void created.close().catch(() => undefined)
    }
  }, [])
  return ctx
}
