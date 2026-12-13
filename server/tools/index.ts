import { projectStatus } from '../artifacts/index'
import { type ToolResult } from './brief'
import { type ToolCtx } from './context'

export * from './audio'
export * from './beats'
export * from './brief'
export * from './context'
export * from './fetch-url'
export * from './images'
export * from './music'
export * from './notes'
export * from './read'
export * from './reader'
export * from './render'
export * from './research'
export * from './script'

export async function getStatus(ctx: ToolCtx): Promise<ToolResult & { stages: unknown }> {
  const status = await projectStatus(ctx.projectId)
  return {
    ok: true,
    kind: 'status',
    version: 0,
    summary: `${status.current} · ${status.doneCount}/${status.total}`,
    current: status.current,
    doneCount: status.doneCount,
    total: status.total,
    stages: status.stages.map((s) => ({
      kind: s.kind,
      state: s.state,
      summary: s.summary,
      reason: s.reason,
    })),
  }
}
