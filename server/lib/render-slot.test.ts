import { afterEach, expect, it, vi } from 'vitest'
import { tryImageSlot, waitImageSlot, tryRemoteRenderSlot, tryRenderSlot, tryUploadConvertSlot, waitModelThumbSlot, waitRenderSlot, waitUploadConvertSlot } from './render-slot'

it('waits for the previous 3D thumbnail to release its device', async () => {
  const release = await waitModelThumbSlot()
  const started = vi.fn()
  const next = waitModelThumbSlot().then((done) => {
    started()
    done()
  })
  await Promise.resolve()
  expect(started).not.toHaveBeenCalled()
  release()
  await next
  expect(started).toHaveBeenCalledOnce()
})

it('keeps three separate sets of places: renderers here, renders sent out, and conversions of uploads', async () => {
  const renderer = tryRenderSlot()!
  expect(tryRenderSlot()).toBeUndefined()
  // A full set of renderers does not take a place from the other two.
  const conversion = tryUploadConvertSlot()!
  expect(conversion).toBeTypeOf('function')
  expect(tryUploadConvertSlot()).toBeUndefined()
  const out1 = tryRemoteRenderSlot()!
  const out2 = tryRemoteRenderSlot()!
  expect(out1).toBeTypeOf('function')
  expect(out2).toBeTypeOf('function')
  // The ones sent out are capped (two by default) and have no line: a full set answers nothing.
  expect(tryRemoteRenderSlot()).toBeUndefined()
  out1()
  const out3 = tryRemoteRenderSlot()!
  expect(out3).toBeTypeOf('function')
  // A conversion waits in a line of its own, and a render does not wait behind it.
  const waiting = waitUploadConvertSlot()
  expect(tryRenderSlot()).toBeUndefined() // still taken by `renderer`, not by the conversion line
  conversion()
  ;(await waiting)()
  renderer()
  out2()
  out3()
})

it('takes the number of places sent out from RENDER_REMOTE_MAX_CONCURRENT', () => {
  vi.stubEnv('RENDER_REMOTE_MAX_CONCURRENT', '1')
  const only = tryRemoteRenderSlot()!
  expect(tryRemoteRenderSlot()).toBeUndefined()
  only()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

it('lets one render at a time by default, and starts the waiting ones first come first served', async () => {
  const first = tryRenderSlot()!
  expect(first).toBeTypeOf('function')
  expect(tryRenderSlot()).toBeUndefined()

  const order: string[] = []
  const second = waitRenderSlot().then((release) => { order.push('second'); return release })
  const third = waitRenderSlot().then((release) => { order.push('third'); return release })
  await new Promise((r) => setTimeout(r, 10))
  expect(order).toEqual([])

  first()
  first() // a second call is harmless
  const releaseSecond = await second
  expect(order).toEqual(['second'])
  // Somebody is waiting: a newcomer does not jump the line.
  expect(tryRenderSlot()).toBeUndefined()
  releaseSecond()
  ;(await third)()
  expect(order).toEqual(['second', 'third'])

  const free = tryRenderSlot()
  expect(free).toBeTypeOf('function')
  free!()
})

it('runs as many at once as RENDER_MAX_CONCURRENT says', async () => {
  vi.stubEnv('RENDER_MAX_CONCURRENT', '2')
  const a = tryRenderSlot()!
  const b = tryRenderSlot()!
  expect(tryRenderSlot()).toBeUndefined()
  a()
  b()
})

it('holds 24 picture calls for the whole server by default and queues the rest (IMAGE_MAX_CONCURRENT)', async () => {
  const held = Array.from({ length: 24 }, () => tryImageSlot()!)
  expect(held.every((release) => typeof release === 'function')).toBe(true)
  expect(tryImageSlot()).toBeUndefined()
  // A renderer is a different set of places.
  const renderer = tryRenderSlot()!
  expect(renderer).toBeTypeOf('function')
  renderer()
  let granted = false
  const waiting = waitImageSlot().then((release) => { granted = true; return release })
  await new Promise((r) => setTimeout(r, 10))
  expect(granted).toBe(false)
  held[0]()
  const release = await waiting
  expect(granted).toBe(true)
  release()
  held.slice(1).forEach((r) => r())

  vi.stubEnv('IMAGE_MAX_CONCURRENT', '2')
  const a = tryImageSlot()!
  const b = tryImageSlot()!
  expect(tryImageSlot()).toBeUndefined()
  a()
  b()
})

it('takes a waiter out of the line when it is cancelled', async () => {
  const held = tryRenderSlot()!
  const stop = new AbortController()
  const cancelled = waitRenderSlot(stop.signal)
  const after = waitRenderSlot()
  stop.abort()
  await expect(cancelled).rejects.toBeDefined()
  held()
  // The one behind it gets the renderer, and nobody holds it for the cancelled one.
  const release = await after
  release()
  const free = tryRenderSlot()
  expect(free).toBeTypeOf('function')
  free!()
})
