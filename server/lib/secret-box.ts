import crypto from 'node:crypto'


const PREFIX = 'v1:'

/** What is wrong with a settings secret, or null. Same rules as the session secret. */
export function settingsSecretProblem(secret: string): string | null {
  const hex = /^[0-9a-fA-F]+$/.test(secret)
  const base64 = /^[A-Za-z0-9+/_-]+={0,2}$/.test(secret)
  if (!hex && !base64) return 'must be hex or base64'
  if (secret.length < (hex ? 64 : 43)) return 'is too short'
  if (new Set(secret).size < 10) return 'is not random'
  return null
}

export function settingsSecretKey(): Buffer | undefined {
  const raw = process.env.SETTINGS_SECRET?.trim()
  if (!raw || settingsSecretProblem(raw)) return undefined
  return crypto.createHash('sha256').update(raw).digest()
}

export function keyTail(key: string): string {
  return key.slice(-4)
}

export interface SealedSecret {
  /** `'v1:' + base64(iv + tag + ciphertext)` */
  enc: string
  tail: string
}

export function sealSecret(plain: string, secret: Buffer): SealedSecret {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', secret, iv)
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return { enc: PREFIX + Buffer.concat([iv, tag, ciphertext]).toString('base64'), tail: keyTail(plain) }
}

export function openSecret(enc: string, secret: Buffer): string | undefined {
  if (!enc.startsWith(PREFIX)) return undefined
  try {
    const raw = Buffer.from(enc.slice(PREFIX.length), 'base64')
    if (raw.length < 12 + 16) return undefined
    const iv = raw.subarray(0, 12)
    const tag = raw.subarray(12, 28)
    const decipher = crypto.createDecipheriv('aes-256-gcm', secret, iv)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()])
    return plain.toString('utf8')
  } catch {
    return undefined
  }
}
