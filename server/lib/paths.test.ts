import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { projectDir, projectFile } from './paths'

it('rejects traversal through either the project id or file path', () => {
  for (const id of ['..', '../other', '..\\other', 'C:\\data', 'a/b', 'a:b']) {
    expect(() => projectDir(id)).toThrow()
  }
  for (const rel of ['../other/file', '../../.env']) {
    expect(() => projectFile('p-valid', rel)).toThrow()
  }
})

describe('a file inside a project', () => {
  it('is any ordinary name below the project directory, and the directory itself', () => {
    expect(projectFile('p1', '.')).toBe(projectDir('p1'))
    expect(projectFile('p1', 'assets/b1.png')).toBe(path.join(projectDir('p1'), 'assets', 'b1.png'))
    expect(projectFile('p1', 'chats/c1.events.jsonl')).toBe(path.join(projectDir('p1'), 'chats', 'c1.events.jsonl'))
  })

  it('is never a hidden name, at any depth: the agent CLI reads such files from the project directory', () => {
    for (const rel of ['.hidden/settings.json', 'assets/.hidden/settings.json', 'assets/.x/b1.png', './.env']) {
      expect(() => projectFile('p1', rel), rel).toThrow(expect.objectContaining({ code: 'bad_path' }))
    }
  })

  it('never leaves the project directory', () => {
    expect(() => projectFile('p1', '../p2/brief.json')).toThrow()
    expect(() => projectFile('p1', '/etc/passwd')).toThrow()
  })
})
