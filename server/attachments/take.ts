import fs from 'node:fs/promises'
import path from 'node:path'
import { extensionOf } from '../../shared/attachments'
import { ensureDir } from '../lib/ensure-dir'
import { AppError, notFound } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { convertUpload, inspectUpload } from '../uploads/convert'
import { attachmentPath, readAttachment } from './store'

/** The kinds of attached file that can become a piece of the video. */
export type TakenKind = 'image' | 'video' | 'audio'

/** The attached pictures and sounds taken as they are (the export and the files panel read these). */
const COPY_EXT: Record<'image' | 'audio', readonly string[]> = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
  audio: ['mp3', 'wav', 'm4a'],
}

const WRONG_EXT: Record<'image' | 'audio', string> = {
  image: 'Choose a PNG, JPG, WebP or GIF image.',
  audio: 'Choose MP3, WAV or M4A audio.',
}

export interface TakenAttachment {
  /** The copy, relative to the project (`<base>.<ext>`). */
  file: string
  kind: TakenKind
  /** The name it was attached under, with its extension. */
  name: string
}

/**
 * Takes an attached file (an upload, or a picture made in the source panel) into
 * the project as its own copy at `<base>.<ext>`: a picture or sound copied as it
 * is, a clip re-encoded to .mp4 as an upload to a scene is (a phone's .mov plays
 * in the export). The timeline's tracks, the pencil's picture and the BGM all
 * take attachments through this.
 */
export async function takeAttachment(
  ctx: { projectId: string; signal?: AbortSignal },
  attachmentId: string,
  want: { kinds: readonly TakenKind[]; base: string; wrongKind: string },
): Promise<TakenAttachment> {
  const id = ctx.projectId
  const meta = await readAttachment(id, attachmentId)
  if (!meta) throw notFound('Attachment')
  const kind = want.kinds.find((k) => k === meta.kind)
  if (!kind) throw new AppError('bad_kind', want.wrongKind)
  const source = attachmentPath(id, meta.id)
  if (kind === 'video') {
    const file = `${want.base}.mp4`
    const signal = ctx.signal ?? new AbortController().signal
    await ensureDir(path.dirname(projectFile(id, file)))
    const info = await inspectUpload(source, signal).catch(() => {
      throw new AppError('bad_kind', 'Could not read the video. Choose another file.')
    })
    if (info.kind !== 'video') throw new AppError('bad_kind', want.wrongKind)
    await convertUpload(source, projectFile(id, file), info, signal, () => undefined)
    return { file, kind, name: meta.name }
  }
  const ext = extensionOf(meta.name)
  if (!COPY_EXT[kind].includes(ext)) throw new AppError('bad_kind', WRONG_EXT[kind])
  const file = `${want.base}.${ext === 'jpeg' ? 'jpg' : ext}`
  await ensureDir(path.dirname(projectFile(id, file)))
  await fs.copyFile(source, projectFile(id, file))
  return { file, kind, name: meta.name }
}

/** An attached file's name without its extension (a piece's title). */
export function bareName(name: string): string {
  return name.replace(/\.[^.]+$/, '') || name
}
