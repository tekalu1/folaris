import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import type { RenderPage } from '../../shared/docs-contract'
import { withPdf } from './extract'

export const renderPage: RenderPage = async ({ pdfPath, page, width, outPath, highlight }) => {
  if (!Number.isSafeInteger(width) || width <= 0) throw new Error('Choose a positive page width.')
  return withPdf(await readFile(pdfPath), async pdf => {
    const source = await pdf.getPage(page)
    const viewport = source.getViewport({ scale: width / source.getViewport({ scale: 1 }).width })
    const height = Math.round(viewport.height)
    const canvas = createCanvas(width, height)
    const ctx = canvas.getContext('2d')
    await source.render({ viewport, canvas: null, canvasContext: ctx as unknown as CanvasRenderingContext2D }).promise
    ctx.globalCompositeOperation = 'multiply'
    ctx.fillStyle = 'rgba(255, 216, 48, 0.58)'
    for (const b of highlight ?? []) ctx.fillRect(b.x * width, b.y * height, b.width * width, b.height * height)
    await mkdir(dirname(outPath), { recursive: true })
    await writeFile(outPath, await canvas.encode('png'))
    return { path: outPath, width, height }
  })
}
