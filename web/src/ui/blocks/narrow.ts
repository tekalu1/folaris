import { useEffect, useState } from 'react'

const NARROW = '(width < 40rem)'

const matches = () => typeof window !== 'undefined' && window.matchMedia(NARROW).matches

export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(matches)
  useEffect(() => {
    const media = window.matchMedia(NARROW)
    const update = () => setNarrow(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return narrow
}
