import { execFile, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { stopIfCancelled } from '../lib/errors'
import { ffmpegTool } from '../lib/ffmpeg'

const exec = promisify(execFile)
const formats = 'jpeg_pipe,png_pipe,webp_pipe,tiff_pipe,bmp_pipe,gif,mov,matroska,webm,avi,mpeg,mpegts,flv'
const inputOptions = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', formats]
const ffmpegImageFormats = new Set(['jpeg_pipe', 'png_pipe', 'webp_pipe', 'tiff_pipe', 'bmp_pipe', 'gif'])
const stillImageFormats = new Set(['jpeg', 'png', 'webp', 'tiff', 'gif', 'heif'])

// The upload session deletes each staging file as soon as conversion finishes.
// On Windows a cached open file would prevent that cleanup.
sharp.cache({ files: 0 })

export async function inspectUpload(source: string, signal: AbortSignal) {
  stopIfCancelled(signal)
  const image = await sharp(source).metadata().catch(() => undefined)
  stopIfCancelled(signal)
  if (image?.format && stillImageFormats.has(image.format)) {
    return { kind: 'image', durationSec: undefined, useSharp: true } as const
  }
  const probe = ffmpegTool('ffprobe')
  const { stdout } = await exec(probe.bin, [
    '-v', 'error', ...inputOptions, '-show_entries', 'stream=codec_type:format=format_name,duration', '-of', 'json', source,
  ], { ...probe.options, signal })
  const info = JSON.parse(stdout) as {
    streams?: { codec_type: string }[]
    format?: { format_name: string; duration?: string }
  }
  if (!info.streams?.some(stream => stream.codec_type === 'video') || !info.format) throw new Error('No visual stream')
  const kind = ffmpegImageFormats.has(info.format.format_name) ? 'image' : 'video'
  const duration = Number(info.format.duration)
  return { kind, durationSec: kind === 'video' && duration > 0 ? duration : undefined, useSharp: false } as const
}

export async function convertUpload(
  source: string,
  target: string,
  info: Awaited<ReturnType<typeof inspectUpload>>,
  signal: AbortSignal,
  onProgress: (ratio: number) => void,
): Promise<void> {
  stopIfCancelled(signal)
  if (info.useSharp) {
    await sharp(source)
      .autoOrient()
      .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toFile(target)
    return
  }
  const output = info.kind === 'image'
    ? ['-frames:v', '1', '-vf', "scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease", '-q:v', '2', '-update', '1']
    : ['-map', '0:V:0', '-map', '0:a:0?', '-vf',
      "scale=w='min(1080,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-c:v', 'libx264', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart']
  const ffmpeg = ffmpegTool('ffmpeg')
  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpeg.bin, [
      '-v', 'error', '-nostdin', '-y', '-progress', 'pipe:1', '-filter_threads', '1',
      ...inputOptions, '-i', source, ...output, '-threads', '2', target,
    ], { ...ffmpeg.options, signal, stdio: ['ignore', 'pipe', 'ignore'] })
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (!line.startsWith('out_time_us=') || !info.durationSec) return
      const ratio = Number(line.slice('out_time_us='.length)) / 1_000_000 / info.durationSec
      if (Number.isFinite(ratio)) onProgress(Math.max(0, Math.min(ratio, 0.99)))
    })
    let spawnError: Error | undefined
    child.once('error', error => { spawnError = error })
    child.once('close', code => code === 0 && !spawnError ? resolve() : reject(spawnError ?? new Error('ffmpeg conversion failed')))
  })
}
