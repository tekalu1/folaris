import sharp from 'sharp'
import { z } from 'zod'
import { canvasOf } from '../../shared/style'
import { MAX_MARKS } from '../../shared/marks'
import type { Format, Mark } from '../../shared/types'
import { shownIn } from '../chat/shown'
import { readEvents } from '../chat/store'
import { AppError } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { type MarkContext, markContext, markWhere, sceneOf, seenAsPicture } from '../marks/prompt'
import { formatOf } from '../tools/brief'
import { defineOp, withPictures } from './registry'

interface Frame { width: number; height: number }

function frameOf(format?: Format): Frame {
  const { width, height } = canvasOf(format)
  return { width: width / 2, height: height / 2 }
}

type PreviewMark = Mark & { target: Extract<Mark['target'], { kind: 'preview' }> }

function overlay(marks: readonly PreviewMark[], { width, height }: Frame): Buffer {
  const r = 22
  const parts = marks.map(({ n, target }) => {
    const x = target.x * width
    const y = target.y * height
    const label = (cx: number, cy: number): string =>
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#3a3a3c" stroke="#ffffff" stroke-width="3"/>` +
      `<text x="${cx}" y="${cy + 8}" font-family="sans-serif" font-size="24" font-weight="700" fill="#ffffff" text-anchor="middle">${n}</text>`
    if (target.w !== undefined && target.h !== undefined) {
      const w = target.w * width
      const h = target.h * height
      return (
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="none" stroke="#ffffff" stroke-width="5"/>` +
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="none" stroke="#3a3a3c" stroke-width="2"/>` +
        label(Math.max(r, Math.min(width - r, x)), Math.max(r, Math.min(height - r, y)))
      )
    }
    return label(Math.max(r, Math.min(width - r, x)), Math.max(r, Math.min(height - r, y)))
  })
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${parts.join('')}</svg>`)
}

async function drawn(file: string, marks: readonly PreviewMark[], frame: Frame): Promise<string> {
  const data = await sharp(file, { limitInputPixels: 100_000_000 })
    .rotate()
    .resize({ ...frame, fit: 'cover' })
    .composite([{ input: overlay(marks, frame), top: 0, left: 0 }])
    .jpeg({ quality: 82 })
    .toBuffer()
  return data.toString('base64')
}

async function plain(file: string, frame: Frame): Promise<string> {
  const edge = Math.max(frame.width, frame.height)
  const data = await sharp(file, { limitInputPixels: 100_000_000 }).rotate().resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer()
  return data.toString('base64')
}

function shownFile(ctx: MarkContext, target: { show: string; item: number }): string | undefined {
  return ctx.shown.find((s) => s.id === target.show)?.items.find((i) => i.n === target.item)?.file
}

export const markOps = [
  defineOp({
    id: 'marks.look',
    scope: 'project',
    ai: 'catalog',
    summary: 'View the latest marks in this chat.',
    input: z.object({
      n: z.array(z.number().int().min(1)).max(MAX_MARKS).optional().describe('Mark numbers to view (default all)'),
    }),
    example: {},
    run: async (ctx, args) => {
      if (!ctx.chatId) throw new AppError('bad_input', 'Open marks from the chat containing them.')
      const events = await readEvents(ctx.projectId, ctx.chatId)
      let all: Mark[] = []
      for (let i = events.length - 1; i >= 0 && !all.length; i--) {
        const event = events[i]
        if (event?.type === 'user' && event.marks?.length) all = event.marks
      }
      if (!all.length) return { marks: [], note: 'No marks in this chat yet.' }
      const wanted = args.n?.length ? all.filter((mark) => args.n?.includes(mark.n)) : all
      if (!wanted.length) throw new AppError('bad_input', `Unknown mark. Available numbers: ${all.map((m) => m.n).join('·')}).`)

      const known = await markContext(ctx.projectId, shownIn(events))
      const frame = frameOf(await formatOf(ctx.projectId))
      const byBeat = new Map<string, PreviewMark[]>()
      for (const mark of wanted) {
        if (mark.target.kind !== 'preview') continue
        const list = byBeat.get(mark.target.beatId) ?? []
        list.push(mark as PreviewMark)
        byBeat.set(mark.target.beatId, list)
      }

      const pictures: { data: string; mimeType: string }[] = []
      const pictureOf = new Map<string, number>()
      const notes: string[] = []
      for (const [beatId, marks] of byBeat) {
        const { scene, beat } = sceneOf(known, beatId, marks[0]?.target.scene ?? 0)
        if (!beat) {
          notes.push(`Scene ${scene} (${beatId}) no longer exists.`)
          continue
        }
        if (!beat.asset.file || beat.asset.status !== 'ready') {
          notes.push(`Scene ${scene} has no image yet.`)
          continue
        }
        if (beat.asset.mediaType === 'video') {
          notes.push(`Scene ${scene} is video. See relative coordinates x and y.`)
          continue
        }
        try {
          pictures.push({ data: await drawn(projectFile(ctx.projectId, beat.asset.file), marks, frame), mimeType: 'image/jpeg' })
          pictureOf.set(beatId, pictures.length)
        } catch {
          notes.push(`Scene ${scene} image unavailable.`)
        }
      }

      const shownPicture = new Map<number, number>()
      for (const mark of wanted) {
        const file = mark.target.kind === 'shown' && seenAsPicture(known, mark.target) ? shownFile(known, mark.target) : undefined
        if (!file) continue
        try {
          pictures.push({ data: await plain(projectFile(ctx.projectId, file), frame), mimeType: 'image/jpeg' })
          shownPicture.set(mark.n, pictures.length)
        } catch {
          notes.push(`Marks: ${mark.n} suggestion image unavailable.`)
        }
      }

      const result = {
        marks: wanted.map((mark) => ({
          n: mark.n,
          where: markWhere(known, mark.target),
          label: mark.label,
          comment: mark.comment,
          target: mark.target,
          ...(mark.target.kind === 'preview' && pictureOf.has(mark.target.beatId) ? { picture: pictureOf.get(mark.target.beatId) } : {}),
          ...(shownPicture.has(mark.n) ? { picture: shownPicture.get(mark.n) } : {}),
        })),
        ...(notes.length ? { notes } : {}),
      }
      return pictures.length ? withPictures(result, pictures) : result
    },
  }),
]
