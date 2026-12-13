import { z } from 'zod'
import { getTts } from '../providers/index'
import { defineOp } from './registry'

/** Account-wide but still local data. Usage and quota operations are intentionally absent. */
export const accountOps = [
  defineOp({
    id: 'voices.list',
    http: { method: 'GET', path: '/voices' },
    scope: 'user',
    ai: 'catalog',
    summary: 'List the narration voices available locally',
    input: z.object({}),
    example: {},
    run: () => getTts().voices(),
  }),
]
