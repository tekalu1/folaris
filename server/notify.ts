import { onArtifactRemoved, onArtifactSaved, readArtifacts, statusOf } from './artifacts/index'
import { onRunningChanged } from './artifacts/running'
import { onTurnsChanged } from './chat/active'
import { emitProjectEvent } from './bus'
import { onRunChanged } from './runs/registry'

let installed = false

export function installNotifications(): void {
  if (installed) return
  installed = true

  onArtifactSaved((projectId, envelope) => {
    emitProjectEvent(projectId, {
      type: 'artifact',
      kind: envelope.kind,
      version: envelope.version,
    })
    void pushStatus(projectId)
  })

  // A deleted artifact has no version left to report; `0` is the screen's cue
  // to fetch and find it gone, which is the same path a save takes.
  onArtifactRemoved((projectId, kind) => {
    emitProjectEvent(projectId, { type: 'artifact', kind, version: 0 })
    void pushStatus(projectId)
  })

  onRunningChanged((projectId) => {
    void pushStatus(projectId)
  })

  // A button press is visible before any tool has managed to start, and a run
  // that *failed* changes nothing on disk at all — this is the only way that
  // reaches the screen.
  onRunChanged((projectId) => {
    void pushStatus(projectId)
  })

  // minute thinking before its first tool moves anything on the rail.
  onTurnsChanged((projectId) => {
    void pushStatus(projectId)
  })
}

async function pushStatus(projectId: string): Promise<void> {
  try {
    const artifacts = await readArtifacts(projectId)
    if (!artifacts.brief) return
    emitProjectEvent(projectId, { type: 'status', status: statusOf(projectId, artifacts) })
  } catch {
    /* a project that vanished mid-write has no status to report */
  }
}
