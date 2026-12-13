import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import i18next from 'i18next'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import '../../i18n'
import { HELP_CHAPTERS, helpAnchorOfStep, helpPath, isHelpAnchor } from '../../lib/help'
import { chaptersOf, questionsOf } from './chapters'
import { MINIS } from './minis'


const t = i18next.t.bind(i18next)
const webSrc = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function sourceFiles(dir = webSrc): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx)$/.test(e.name) && !/\.(test|d)\.ts$/.test(e.name) ? [full] : []
  })
}

describe('the help chapters', () => {
  it('follow the flow, with troubleshooting set apart at the end', () => {
    expect([...chaptersOf(t).map((c) => c.id), 'faq']).toEqual([...HELP_CHAPTERS])
  })

  it('each have 3 to 5 points, every one lighting a place in its drawn screen', () => {
    for (const chapter of chaptersOf(t)) {
      expect(chapter.points.length, chapter.id).toBeGreaterThanOrEqual(3)
      expect(chapter.points.length, chapter.id).toBeLessThanOrEqual(5)
      const html = renderToStaticMarkup(createElement(MINIS[chapter.id]))
      const spots = [...html.matchAll(/data-spot="([\w-]+)"/g)].map((m) => m[1])
      expect(new Set(spots).size, `${chapter.id}  overlap`).toBe(spots.length)
      for (const point of chapter.points) expect(spots, `${chapter.id}.${point.spot}`).toContain(point.spot)
      expect(new Set(chapter.points.map((p) => p.spot)).size, chapter.id).toBe(chapter.points.length)
    }
  })

  it('have their words in the dictionary', () => {
    for (const chapter of chaptersOf(t)) {
      for (const text of [chapter.title, ...chapter.points.flatMap((p) => [p.title, p.sub ?? ''])]) expect(text).not.toMatch(/^(help|frame)\./)
    }
    const questions = questionsOf(t)
    expect(questions.map(q => q.question)).toEqual([t('help.qa.ai.q'), t('help.qa.gone.q')])
    for (const q of questions) for (const text of [q.question, ...q.answers]) expect(text).not.toMatch(/^help\./)
  })
})

describe('the help anchors', () => {
  it('make the URL of each chapter, and of each studio step', () => {
    expect(helpPath()).toBe('/help')
    expect(helpPath('make')).toBe('/help#make')
    expect(isHelpAnchor('faq')).toBe(true)
    expect(isHelpAnchor('bgm')).toBe(false)
    expect([helpAnchorOfStep('plan'), helpAnchorOfStep('make'), helpAnchorOfStep('video')]).toEqual(['plan', 'make', 'export'])
  })

  it('are the only places the app points at', () => {
    const pointed: { file: string; anchor: string }[] = []
    for (const file of sourceFiles()) {
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(/\bmore="(\w+)"|\bhelpPath\('(\w+)'\)/g)) pointed.push({ file: path.relative(webSrc, file), anchor: m[1] ?? m[2] })
    }
    // The regex must find at least one place, so this test can never pass by finding none.
    expect(pointed.length).toBeGreaterThan(0)
    for (const { file, anchor } of pointed) expect(isHelpAnchor(anchor), `${file} → #${anchor}`).toBe(true)
  })
})
