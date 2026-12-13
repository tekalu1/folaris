import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-history-'))
process.env.FOLARIS_DATA_DIR = dataDir

const { createProjectDir, readArtifact, saveArtifact } = await import('../artifacts/store')
const { projectFile } = await import('../lib/paths')
const { recordOperation, undo, redo, restore, listChanges, wasTrimmed } = await import('./record')
const { readChanges, readState, updateChange } = await import('./ledger')
const { keepWindow } = await import('./purge')
const { listHistory } = await import('../artifacts/store')

afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true })
})

const brief = { theme: 'Morning', targetSec: 30, voice: { provider: 'mock' as const, speed: 1 }, title: 'Morning' }

function note(theme: string, summary: string) {
  return { opId: 'brief.set', tool: 'set_brief', input: { theme }, summary }
}

describe("change history", () => {
  it("retains undo targets with a one-row limit", async () => {
    const id = 'p-h-next'
    await createProjectDir(id)
    const ctx = { projectId: id, tool: 'manual' }
    const save = (theme: string) => saveArtifact(id, { kind: 'brief', body: { ...brief, theme }, producedBy: { tool: 'manual' } })
    const check = async (undoLabel?: string, redoLabel?: string) => {
      const next = await listChanges(id, 1)
      expect(next.undoLabel).toBe(undoLabel)
      expect(next.redoLabel).toBe(redoLabel)
    }
    await save('Morning')
    await check()
    await recordOperation(ctx, note('Noon', 'Plan'), () => save('Noon'))
    await recordOperation(ctx, { ...note('Night', 'Delete'), opId: 'tracks.remove' }, () => save('Night'))
    await check('Remove track')
    expect((await undo(id, ctx)).summary).toBe('Undid “Remove track”')
    await check('Edit brief', 'Remove track')
    expect((await undo(id, ctx)).summary).toBe('Undid “Edit brief”')
    await check(undefined, 'Edit brief')
    expect((await redo(id, ctx)).summary).toBe('Redid “Edit brief”')
    await check('Edit brief', 'Remove track')
    expect((await readArtifact(id, 'brief'))?.body.theme).toBe('Noon')
    await redo(id, ctx)
    await check('Remove track')
    expect((await undo(id, ctx)).summary).toBe('Undid “Remove track”')
    await recordOperation(ctx, note('Evening', 'Plan'), () => save('Evening'))
    await check('Edit brief')
  })

  it.each([
    ['documents.read', 'Save verified findings'],
    ['run.render', 'Export video'],
    ['tracks.remove', 'Remove track'],
    ['clips.set', 'Update clip'],
    ['future.edit', 'Edit project'],
  ])('hides internal labels for legacy %s entries', async (opId, label) => {
    const id = 'p-h-label-' + opId.replace('.', '-')
    await createProjectDir(id)
    const ctx = { projectId: id, tool: 'manual' }
    const summary = 'Remove track (scenes  cannot be deleted.tracks.add  of  base  can restore)'
    const op = { opId, tool: ctx.tool, input: {}, summary }
    await saveArtifact(id, { kind: 'brief', body: brief, producedBy: { tool: 'test' } })
    await recordOperation(ctx, op, async () =>
      saveArtifact(id, { kind: 'brief', body: { ...brief, theme: 'After' }, producedBy: { tool: 'manual' } }),
    )
    const [row] = await readChanges(id)
    expect(row!.summary).toBe(label)
    await updateChange(id, row!.seq, { after: row!.after, ops: [op], summary })
    const [shown] = (await listChanges(id)).changes
    expect(shown!.summary).toBe(label)
    expect(shown!.ops[0]!.summary).toBe(label)
    expect((await undo(id, ctx)).summary).toBe(`Undid “${label}”`)
    expect((await redo(id, ctx)).summary).not.toContain('tracks.add')
  })

  it("groups one assistant response", async () => {
    const id = 'p-h-group'
    await createProjectDir(id)
    const ctx = { projectId: id, tool: 'set_brief', chatId: 'c1', turnStartedAt: 100 }
    await recordOperation(ctx, note('One', 'Brief 1'), async () => saveArtifact(id, { kind: 'brief', body: brief, producedBy: { tool: 'set_brief' } }))
    await recordOperation(ctx, note('Two', 'Brief 2'), async () =>
      saveArtifact(id, { kind: 'brief', body: { ...brief, theme: 'Two' }, producedBy: { tool: 'set_brief' } }),
    )
    const changes = await readChanges(id)
    expect(changes).toHaveLength(1)
    expect(changes[0]!.ops).toHaveLength(2)
    expect(changes[0]!.actor).toBe('ai')
    expect(changes[0]!.after.brief).toBe(2)
  })

  it("supports undo and redo", async () => {
    const id = 'p-h-undo'
    await createProjectDir(id)
    await saveArtifact(id, { kind: 'brief', body: brief, producedBy: { tool: 'test' } })
    const ctx = { projectId: id, tool: 'set_brief', chatId: 'c1', turnStartedAt: 1 }
    await recordOperation(ctx, note('New morning', 'Update brief'), async () =>
      saveArtifact(id, { kind: 'brief', body: { ...brief, theme: 'New morning' }, producedBy: { tool: 'set_brief' } }),
    )
    expect((await readArtifact(id, 'brief'))?.body.theme).toBe('New morning')

    const back = await undo(id, { projectId: id, tool: 'history' })
    expect(back.summary).toContain('Undid')
    expect((await readArtifact(id, 'brief'))?.body.theme).toBe('Morning')
    expect((await readState(id)).undo).toHaveLength(0)

    await redo(id, { projectId: id, tool: 'history' })
    expect((await readArtifact(id, 'brief'))?.body.theme).toBe('New morning')
  })

  it("guards against conflicting changes", async () => {
    const id = 'p-h-merge'
    await createProjectDir(id)
    await saveArtifact(id, { kind: 'brief', body: brief, producedBy: { tool: 'test' } })
    const first = await recordOperation({ projectId: id, tool: 'set_brief', chatId: 'c1', turnStartedAt: 1 }, note('B', '1 item'), async () =>
      saveArtifact(id, { kind: 'brief', body: { ...brief, theme: 'B', audience: 'Children' }, producedBy: { tool: 'set_brief' } }),
    )
    await recordOperation({ projectId: id, tool: 'set_brief', chatId: 'c1', turnStartedAt: 2 }, note('C', '2 item'), async () =>
      saveArtifact(id, { kind: 'brief', body: { ...brief, theme: 'C', tone: 'Brighter' }, producedBy: { tool: 'set_brief' } }),
    )
    const seq = (await readChanges(id))[0]!.seq
    const result = await undo(id, { projectId: id, tool: 'history' }, seq)
    const now = (await readArtifact(id, 'brief'))?.body as typeof brief & { audience?: string; tone?: string }
    expect(now.theme).toBe('C')
    expect(now.audience).toBeUndefined()
    expect(now.tone).toBe('Brighter')
    expect(result.kept.some((line) => line.includes('theme'))).toBe(true)
    expect(first).toBeDefined()
  })

  it("allows redo after restoring a version", async () => {
    const id = 'p-h-restore'
    await createProjectDir(id)
    await saveArtifact(id, { kind: 'brief', body: brief, producedBy: { tool: 'test' } })
    for (const [n, theme] of [[1, 'One'], [2, 'Two'], [3, 'Three']] as const) {
      await recordOperation({ projectId: id, tool: 'set_brief', chatId: 'c1', turnStartedAt: n }, note(theme, `Change ${n}`), async () =>
        saveArtifact(id, { kind: 'brief', body: { ...brief, theme }, producedBy: { tool: 'set_brief' } }),
      )
    }
    const changes = await readChanges(id)
    await restore(id, { projectId: id, tool: 'history' }, changes[0]!.seq)
    expect((await readArtifact(id, 'brief'))?.body.theme).toBe('One')
    await redo(id, { projectId: id, tool: 'history' })
    expect((await readArtifact(id, 'brief'))?.body.theme).toBe('Three')
  })
})

describe("history retention", () => {
  const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString()

  it("enforces count and age limits", () => {
    const recent = Array.from({ length: 120 }, () => ({ at: at(0) }))
    expect(keepWindow(recent)).toHaveLength(100)
    const mixed = [...Array.from({ length: 20 }, () => ({ at: at(31) })), ...Array.from({ length: 90 }, () => ({ at: at(0) }))]
    expect(keepWindow(mixed)).toHaveLength(90)
    const oldInside = Array.from({ length: 100 }, () => ({ at: at(0) }))
    oldInside.unshift({ at: at(40) })
    expect(keepWindow(oldInside)).toHaveLength(100)
  })

  it("handles empty and pruned histories", async () => {
    const id = 'p-h-empty'
    await createProjectDir(id)
    expect(await listChanges(id)).toEqual({ changes: [], trimmed: false })
    await saveArtifact(id, { kind: 'brief', body: brief, producedBy: { tool: 'test' } })
    await recordOperation({ projectId: id, tool: 'set_brief', chatId: 'c1', turnStartedAt: 1 }, note('Two', '1 item'), async () =>
      saveArtifact(id, { kind: 'brief', body: { ...brief, theme: 'Two' }, producedBy: { tool: 'set_brief' } }),
    )
    expect(Object.keys((await readState(id)).baseline)).not.toHaveLength(0)
    const listed = await listChanges(id)
    expect(listed.changes).toHaveLength(1)
    expect(listed.trimmed).toBe(false)
  })

  it("handles sequence gaps", () => {
    expect(wasTrimmed([{ seq: 1 }, { seq: 2 }], { brief: 1 })).toBe(false)
    expect(wasTrimmed([{ seq: 3 }, { seq: 4 }], { brief: 2 })).toBe(true)
    expect(wasTrimmed([], {})).toBe(false)
    expect(wasTrimmed([], { brief: 5 })).toBe(true)
  })

  it("removes expired entries and orphaned versions", async () => {
    const id = 'p-h-purge'
    await createProjectDir(id)
    const dir = projectFile(id, 'assets')
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(projectFile(id, 'assets/old.png'), 'old')
    await fs.writeFile(projectFile(id, 'assets/new.png'), 'new')
    const body = (file: string, n: number) => ({ items: { b1: { file, status: 'ready' as const, mediaType: 'image' as const, source: 'upload' as const, queryUsed: '', n } } })
    await saveArtifact(id, { kind: 'assets', producedBy: { tool: 'test' }, body: body('assets/old.png', 0) })
    for (let n = 1; n <= 101; n++) {
      await recordOperation({ projectId: id, tool: 'select_media', chatId: 'c', turnStartedAt: n }, { opId: 'beats.use_asset', tool: 'select_media', input: {}, summary: `Change ${n}` }, async () =>
        saveArtifact(id, { kind: 'assets', producedBy: { tool: 'select_media' }, body: body('assets/new.png', n) }),
      )
    }
    expect((await readChanges(id)).length).toBeLessThanOrEqual(100)
    expect((await listChanges(id)).trimmed).toBe(true)
    expect(await listHistory(id, 'assets')).not.toContain(1)
    await expect(fs.access(projectFile(id, 'assets/old.png'))).rejects.toThrow()
    await expect(fs.access(projectFile(id, 'assets/new.png'))).resolves.toBeUndefined()
  })
})
