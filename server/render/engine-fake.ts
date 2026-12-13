import fs from 'node:fs/promises'
import type { EngineProgress, EngineRequest } from './engine'

/**
 * A stand-in engine (`RENDER_ENGINE=fake`) that draws nothing: it fetches
 * every URL the composition would fetch, reports progress, and writes a small
 * file that says what it fetched. It exists to run the whole hand-over — the
 * worker, the public URLs, the callbacks — without drawing; it is not for a
 * real server.
 *
 * `FAKE_ENGINE_FAIL=<message>` makes it fail after fetching, and
 * `FAKE_ENGINE_STEP_MS` (default 20) sets how long one of its ten steps takes.
 */
export async function render({ props, outputFile, signal, onProgress }: EngineRequest): Promise<void> {
  signal?.throwIfAborted()
  const urls = [
    props.fontUrl,
    ...(props.bgm ? [props.bgm.url] : []),
    ...props.beats.flatMap((beat) => [
      beat.asset?.file ? `${props.fileBase}/${beat.asset.file}` : undefined,
      beat.audio?.file ? `${props.fileBase}/${beat.audio.file}` : undefined,
    ]).filter((url): url is string => !!url),
    ...(props.timeline?.tracks ?? props.tracks ?? []).flatMap((track) =>
      (track.clips ?? []).flatMap((clip) => (clip.file ? [`${props.fileBase}/${clip.file}`] : [])),
    ),
  ]
  const fetched: Array<{ url: string; status: number; bytes: number }> = []
  for (const url of urls) {
    const res = await fetch(url, { signal })
    const bytes = (await res.arrayBuffer()).byteLength
    fetched.push({ url: url.replace(/\/render-files\/[^/]+\//, '/render-files/<token>/'), status: res.status, bytes })
  }
  const step = Number(process.env.FAKE_ENGINE_STEP_MS ?? 20)
  const total = 300
  for (let i = 1; i <= 10; i++) {
    signal?.throwIfAborted()
    await new Promise((resolve) => setTimeout(resolve, step))
    const progress: EngineProgress = {
      ratio: i / 10,
      renderedFrames: Math.round((total * i) / 10),
      encodedFrames: Math.round((total * i) / 10),
      totalFrames: total,
      stage: i < 8 ? 'drawing' : i < 10 ? 'encoding' : 'muxing',
    }
    onProgress(progress)
  }
  if (process.env.FAKE_ENGINE_FAIL) throw new Error(process.env.FAKE_ENGINE_FAIL)
  await fs.writeFile(outputFile, `FAKE-MP4\n${JSON.stringify({ fetched })}\n`)
}
