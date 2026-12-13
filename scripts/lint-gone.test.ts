import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ts from 'ts5'
import { describe, expect, it } from 'vitest'
import { GONE_FIELDS, GONE_KEYS, GONE_NAMES, GONE_TEXTS, ROOT, scanDictionaries, scanProgram } from './lint-gone'

function hitsOf(files: Record<string, string>) {
  const abs = (name: string) => path.join(ROOT, name)
  const memory = new Map(Object.entries(files).map(([name, text]) => [abs(name), text]))
  const options: ts.CompilerOptions = { noEmit: true, noLib: true, strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler }
  const host = ts.createCompilerHost(options)
  const base = { fileExists: host.fileExists.bind(host), readFile: host.readFile.bind(host), getSourceFile: host.getSourceFile.bind(host) }
  host.fileExists = (f) => memory.has(path.normalize(f)) || base.fileExists(f)
  host.readFile = (f) => memory.get(path.normalize(f)) ?? base.readFile(f)
  host.getSourceFile = (f, lang, onError, shouldCreate) => {
    const text = memory.get(path.normalize(f))
    return text === undefined ? base.getSourceFile(f, lang, onError, shouldCreate) : ts.createSourceFile(f, text, lang)
  }
  const program = ts.createProgram({ rootNames: [...memory.keys()], options, host })
  return scanProgram(program).map((h) => `${h.file}:${h.line} ${h.name}`)
}

const TYPES = [
  'export interface Clip { id: string; fromSec: number; toSec?: number; file?: string; text?: string; object?: ClipObject }',
  'export interface ClipObject { shape: string; color: string }',
  'export interface Track { id: string; name?: string; clips?: Clip[] }',
  'export interface MusicTrack { id: string; file: string }',
  'export interface Box { x: number; y: number; size: number }',
].join('\n')

describe("removed names", () => {
  it("documents each removal", () => {
    for (const g of [...GONE_NAMES, ...GONE_KEYS]) expect(g.why).not.toBe('')
    for (const g of GONE_FIELDS) {
      expect(g.fields.length).toBeGreaterThan(0)
      expect(g.why).not.toBe('')
    }
  })

  it("rejects obsolete track fields", () => {
    const code = [
      "import type { Track, Clip, MusicTrack, Box } from './types'",
      'declare const t: Track',
      'declare const c: Clip',
      'declare const m: MusicTrack',
      'declare const b: Box',
      'export const a = t.fromSec',
      'export const b2 = c.fromSec + (c.file ? 1 : 0)',
      'export const d = m.file',
      'export const e = b.size',
      'export const f: Track = { id: "x", text: "y" }',
    ].join('\n')
    expect(hitsOf({ 'shared/types.ts': TYPES, 'shared/use.ts': code })).toEqual(['shared/use.ts:6 Track.fromSec', 'shared/use.ts:10 Track.text'])
  })

  it("rejects obsolete shape coordinates", () => {
    const code = [
      "import type { ClipObject } from './types'",
      'declare const o: ClipObject',
      'export const a = o.size',
      'export type TrackObject = { shape: string }',
    ].join('\n')
    expect(hitsOf({ 'shared/types.ts': TYPES, 'shared/use.ts': code })).toEqual(['shared/use.ts:3 ClipObject.size', 'shared/use.ts:4 TrackObject'])
  })

  it("rejects obsolete scene fields", () => {
    const types = [
      'export interface Beat { id: string; keys?: { w?: number[] } }',
      'export interface BeatSpec { id: string; keys?: { w?: number[] } }',
    ].join('\n')
    const code = [
      "import type { Beat, BeatSpec } from './types'",
      'declare const b: Beat',
      'declare const s: BeatSpec',
      'declare const raw: Record<string, unknown>',
      'export const a = b.motion',
      'export const c: BeatSpec = { id: "x", motion: 1 }',
      'export const d = raw.motion',
      'export const e = s.keys',
    ].join('\n')
    expect(hitsOf({ 'shared/types.ts': types, 'shared/use.ts': code })).toEqual(['shared/use.ts:5 Beat.motion', 'shared/use.ts:6 BeatSpec.motion'])
  })

  it("detects references to deleted keys", () => {
    const code = [
      'declare const t: (key: string) => string',
      "export const a = t('gallery.sample.studio')",
      "export const b = t('planDocs.brief.shape.short')",
      "export const c = t('planDocs.brief.row.format')",
      "export const d = t('works.kind.studio')",
    ].join('\n')
    expect(hitsOf({ 'web/src/use.ts': code })).toEqual(['web/src/use.ts:2 gallery.sample.studio', 'web/src/use.ts:3 planDocs.brief.shape'])
  })

  it("checks dictionaries for deleted branches", () => {
    expect(scanDictionaries()).toEqual([])
  })

  it("detects outdated labels", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'gone-text-'))
    try {
      const dir = path.join(root, 'web/src/i18n/locales/en')
      mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(dir, 'ui.json'), JSON.stringify({ works: { kind: { short: 'Explainer short' } } }))
      const hits = scanDictionaries(root)
      expect(hits.map((h) => h.name)).toEqual([GONE_TEXTS[0].name])
      expect(hits[0].file).toBe('web/src/i18n/locales/en/ui.json')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
