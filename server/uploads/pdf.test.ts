import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PDFDocument } from '@napi-rs/canvas'

it('saves separate PDFs in one project and serializes the size check', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pdf-attachments-'))
  vi.stubEnv('FOLARIS_DATA_DIR', dir)
  try {
    const { storePdf } = await import('./pdf')
    const { listAttachments } = await import('../attachments/store')
    const doc = new PDFDocument()
    doc.beginPage(100, 100)
    doc.endPage()
    const bytes = doc.close()
    const signal = new AbortController().signal
    async function upload(name: string, size: number) {
      const id = randomUUID()
      const source = join(dir, id)
      await writeFile(source, bytes)
      await storePdf('project', { id, name, bytes: size }, source, signal)
    }
    // Simulate large transfer sizes with tiny fixtures.
    await Promise.all([upload('one.pdf', 200_000_000), upload('two.pdf', 200_000_000)])
    await expect(upload('three.pdf', 200_000_000)).rejects.toThrow('512 MiB')
    const saved = await listAttachments('project')
    expect(saved.map(file => file.name).sort()).toEqual(['one.pdf', 'two.pdf'])
    expect(saved.every(file => file.type === 'application/pdf')).toBe(true)
  } finally {
    vi.unstubAllEnvs()
    await rm(dir, { recursive: true, force: true })
  }
})
