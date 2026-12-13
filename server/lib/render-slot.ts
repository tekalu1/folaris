import { positiveEnv } from './activity'
import { AppError } from './errors'

/**
 * The jobs this server runs at once, for everybody, and the line of the ones
 * waiting for a place. Separate queues keep unrelated work independent:
 *
 *  - the picture calls to the image provider (`IMAGE_MAX_CONCURRENT`, default
 *    24), across every user and every video. One generation already runs
 *    `AUTO_IMAGE_CONCURRENCY` of them at a time, so this is the provider-side
 *    guard when several people generate together;
 *  - the renderers on this server (`RENDER_MAX_CONCURRENT`, default 1);
 *  - 3D thumbnails share the process-wide WebGPU globals installed by xinema;
 *  - the renders handed to somebody else's machine (`RENDER_REMOTE_MAX_CONCURRENT`,
 *    default 2; `server/render/dispatch.ts`). It is the guard on what the
 *    outside bills us, and it has no line: a render that finds it taken waits
 *    for a renderer here instead;
 *  - the conversions of uploaded videos and pictures (`UPLOAD_CONVERT_MAX_CONCURRENT`,
 *    default 1). It is ffmpeg on this server, so it stays here whatever happens
 *    to rendering, and it does not make a render wait (nor the other way round).
 *
 * One that finds all the places taken is not refused: it waits, first come
 * first served, and starts by itself when one is free. Nothing about the line —
 * where one stands in it, or how long it is — leaves this file, so nobody is
 * told that somebody else is using the app. The line lives in memory only: a
 * restart empties it, and whoever was in it sees their work end and starts it
 * again.
 */

interface Waiter {
  grant: (release: () => void) => void
}

interface Slots {
  /** A place at once, or nothing when all are taken or somebody is already waiting (nobody jumps the line). */
  tryHold(): (() => void) | undefined
  wait(signal?: AbortSignal): Promise<() => void>
  /** How many places are taken right now. */
  held(): number
}

function createSlots(capacity: () => number): Slots {
  let running = 0
  const line: Waiter[] = []

  const hold = (): (() => void) => {
    running += 1
    let released = false
    return () => {
      if (released) return
      released = true
      running -= 1
      drain()
    }
  }

  function drain(): void {
    while (line.length > 0 && running < capacity()) line.shift()!.grant(hold())
  }

  const tryHold = (): (() => void) | undefined => (line.length === 0 && running < capacity() ? hold() : undefined)

  return {
    tryHold,
    held: () => running,
    wait(signal) {
      const now = tryHold()
      if (now) return Promise.resolve(now)
      return new Promise((resolve, reject) => {
        const cancelled = (): void => {
          const at = line.indexOf(waiter)
          if (at >= 0) line.splice(at, 1)
          reject(signal?.reason ?? new AppError('cancelled', 'Cancelled.'))
        }
        const waiter: Waiter = {
          grant: (release) => {
            signal?.removeEventListener('abort', cancelled)
            resolve(release)
          },
        }
        if (signal?.aborted) return cancelled()
        signal?.addEventListener('abort', cancelled, { once: true })
        line.push(waiter)
      })
    },
  }
}

const imageCalls = createSlots(() => positiveEnv('IMAGE_MAX_CONCURRENT', 24))
const renderers = createSlots(() => positiveEnv('RENDER_MAX_CONCURRENT', 1))
const modelThumbs = createSlots(() => 1)
const remote = createSlots(() => positiveEnv('RENDER_REMOTE_MAX_CONCURRENT', 2))
const conversions = createSlots(() => positiveEnv('UPLOAD_CONVERT_MAX_CONCURRENT', 1))

/** A place for one call to the image provider, or nothing when all are taken or somebody is already waiting. */
export const tryImageSlot = imageCalls.tryHold
/** Waits for a place for one call to the image provider. */
export const waitImageSlot = imageCalls.wait

/** A renderer on this server at once, or nothing when all are taken or somebody is already waiting. */
export const tryRenderSlot = renderers.tryHold
/** Waits for a renderer on this server. */
export const waitRenderSlot = renderers.wait
export const waitModelThumbSlot = modelThumbs.wait

/** A place for a render run on the outside, or nothing when they are all taken. It never has a line. */
export function tryRemoteRenderSlot(): (() => void) | undefined {
  return remote.tryHold()
}

/** A place to convert an uploaded file on this server, or nothing when all are taken. */
export const tryUploadConvertSlot = conversions.tryHold
export const waitUploadConvertSlot = conversions.wait
