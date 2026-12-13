const THUMB_STEPS = [256, 512, 1080] as const

export function previewThumbWidth(displayWidth: number, devicePixelRatio: number, canvasWidth: number): number | undefined {
  if (!(displayWidth > 0) || !(canvasWidth > 0)) return undefined
  const px = Math.round(displayWidth * (devicePixelRatio > 0 ? devicePixelRatio : 1))
  const cap = Math.round(canvasWidth)
  return Math.min(cap, THUMB_STEPS.find((step) => step >= px) ?? cap)
}

export function withThumbWidth(src: string, width: number | undefined): string {
  if (width === undefined || /^(?:data|blob):/.test(src)) return src
  return `${src}${src.includes('?') ? '&' : '?'}w=${width}`
}
