import fs from 'node:fs/promises'

export function isMissingFile(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/** The parsed file, or `null` when it does not exist. Every other failure is thrown. */
export async function readJsonOrNull<T>(file: string): Promise<T | null> {
  let raw: string
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch (err) {
    if (isMissingFile(err)) return null
    throw err
  }
  try {
    return JSON.parse(raw) as T
  } catch (err) {
    throw new Error(`${file} is not valid JSON`, { cause: err })
  }
}
