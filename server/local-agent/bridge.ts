import type { AgentStatus, Chat, ChatEvent } from '../../shared/types'
import { AppError } from '../lib/errors'
import { projectDir } from '../lib/paths'

/** The seam between the chat and the local implementation answering it. */
export interface ProjectContext {
  projectId: string
  dir: string
  userId: string
}

interface TurnOutcome {
  costUsd?: number
  costUnknown?: boolean
}

export interface AgentBridge {
  name: string
  ensureSession(chat: Chat, project: ProjectContext): Promise<string>
  runTurn(
    chat: Chat,
    text: string,
    sink: (event: ChatEvent) => void,
    signal: AbortSignal,
    project: ProjectContext,
  ): Promise<void | TurnOutcome>
}

export function projectContext(projectId: string, userId: string): ProjectContext {
  return { projectId, dir: projectDir(projectId), userId }
}

const registry = new Map<string, AgentBridge>()

export function registerBridge(bridge: AgentBridge): void {
  registry.set(bridge.name, bridge)
}

function findBridge(): AgentBridge | undefined {
  return registry.get('mock')
}

export function getBridge(): AgentBridge {
  const bridge = findBridge()
  if (bridge) return bridge
  throw new AppError('agent_unavailable', 'The local writing helper is unavailable.', 503)
}

export function agentStatus(): AgentStatus {
  return { bridge: 'local-mock' }
}
