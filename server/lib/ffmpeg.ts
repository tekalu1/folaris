import { execFile, spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

// Both images put the BtbN pair on PATH in /usr/local/bin.
export function ffmpegPath(): string {
  return process.env.FFMPEG_BIN?.trim() || 'ffmpeg'
}

function probePath(): string {
  const encoder = ffmpegPath()
  if (path.dirname(encoder) !== '.') {
    const sibling = path.join(path.dirname(encoder), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')
    try {
      if (statSync(sibling).isFile()) {
        accessSync(sibling, constants.X_OK)
        return sibling
      }
    } catch {
      // A standalone FFMPEG_BIN can still use ffprobe from PATH.
    }
  }
  return 'ffprobe'
}

export function ffmpegTool(tool: 'ffmpeg' | 'ffprobe') {
  const bin = tool === 'ffmpeg' ? ffmpegPath() : probePath()
  return { bin, options: { windowsHide: true } }
}

export function runFfmpeg(args: string[], timeoutMs = 120_000): Promise<void> {
  const { bin, options } = ffmpegTool('ffmpeg')

  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-hide_banner', '-loglevel', 'error', ...args], {
      ...options,
      stdio: ['ignore', 'ignore', 'pipe'],
    })

    let stderr = ''
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + String(chunk)).slice(-2000)
    })

    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.replace(/\s+/g, ' ').trim()}`))
    })
  })
}

/**
 * The length of a media file in seconds, as ffprobe reads it. A WAV header
 * tells its own length, but a compressed voice (MP3) has none: the container
 * is the honest source.
 */
export async function probeDurationSec(file: string): Promise<number> {
  const probe = ffmpegTool('ffprobe')
  const { stdout } = await exec(
    probe.bin,
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', file],
    { ...probe.options, timeout: 30_000 },
  )
  const seconds = Number(String(stdout).trim())
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`ffprobe could not read the length of ${file}`)
  }
  return seconds
}
