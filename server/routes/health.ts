import { Hono } from 'hono'
import { providerStatus } from '../providers/index'
import { storageUsage } from '../lib/storage'

export const healthRoutes = new Hono()

healthRoutes.get('/health', async (c) => {
  const [providers, storage] = await Promise.all([providerStatus(), storageUsage()])
  return c.json({ ok: true, ...providers, storage })
})
