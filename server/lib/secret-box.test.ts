import crypto from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { keyTail, openSecret, sealSecret, settingsSecretKey, settingsSecretProblem } from './secret-box'

const HEX = crypto.randomBytes(32).toString('hex')
const OTHER_HEX = crypto.randomBytes(32).toString('hex')
const keyOf = (secret: string): Buffer => crypto.createHash('sha256').update(secret).digest()

afterEach(() => vi.unstubAllEnvs())

describe('settingsSecretProblem', () => {
  it('accepts 32 bytes of hex and 43+ chars of base64', () => {
    expect(settingsSecretProblem(HEX)).toBeNull()
    expect(settingsSecretProblem(crypto.randomBytes(32).toString('base64'))).toBeNull()
    expect(settingsSecretProblem(crypto.randomBytes(32).toString('base64url'))).toBeNull()
  })

  it('rejects the wrong shape, short values, and look-alike placeholders', () => {
    expect(settingsSecretProblem('has spaces in it and symbols !!!')).toBe('must be hex or base64')
    expect(settingsSecretProblem('abcdef0123456789')).toBe('is too short')
    expect(settingsSecretProblem('a'.repeat(64))).toBe('is not random')
    expect(settingsSecretProblem('0123456789'.repeat(6) + '0123')).toBe(null) // 10 distinct chars is enough
    expect(settingsSecretProblem('ab'.repeat(32))).toBe('is not random')
  })
})

describe('settingsSecretKey', () => {
  it('is undefined when the variable is absent, blank, or malformed — never throws', () => {
    vi.stubEnv('SETTINGS_SECRET', '')
    expect(settingsSecretKey()).toBeUndefined()
    vi.stubEnv('SETTINGS_SECRET', '   ')
    expect(settingsSecretKey()).toBeUndefined()
    vi.stubEnv('SETTINGS_SECRET', 'short')
    expect(settingsSecretKey()).toBeUndefined()
    vi.stubEnv('SETTINGS_SECRET', 'a'.repeat(64))
    expect(settingsSecretKey()).toBeUndefined()
  })

  it('derives the same 32 bytes (sha256) for the same secret, trimmed', () => {
    vi.stubEnv('SETTINGS_SECRET', `  ${HEX}\n`)
    const key = settingsSecretKey()
    expect(key).toHaveLength(32)
    expect(key?.equals(keyOf(HEX))).toBe(true)
  })
})

describe('sealSecret / openSecret', () => {
  const plain = 'sk-test-0123456789abcdefWXYZ'

  it('round-trips and keeps only the last four characters in the clear', () => {
    const sealed = sealSecret(plain, keyOf(HEX))
    expect(sealed.enc.startsWith('v1:')).toBe(true)
    expect(sealed.enc).not.toContain(plain)
    expect(sealed.enc).not.toContain(plain.slice(0, 12))
    expect(sealed.tail).toBe('WXYZ')
    expect(keyTail(plain)).toBe('WXYZ')
    expect(openSecret(sealed.enc, keyOf(HEX))).toBe(plain)
  })

  it('round-trips non-ASCII and empty-looking edge values', () => {
    for (const value of ['Localized key', 'a', 'k'.repeat(4096)]) {
      expect(openSecret(sealSecret(value, keyOf(HEX)).enc, keyOf(HEX))).toBe(value)
    }
  })

  it('uses a fresh IV every time (the same plaintext never seals to the same text)', () => {
    const a = sealSecret(plain, keyOf(HEX)).enc
    const b = sealSecret(plain, keyOf(HEX)).enc
    expect(a).not.toBe(b)
  })

  it('opens to undefined with a different secret', () => {
    expect(openSecret(sealSecret(plain, keyOf(HEX)).enc, keyOf(OTHER_HEX))).toBeUndefined()
  })

  it('opens to undefined when the text was changed (GCM tag check)', () => {
    const { enc } = sealSecret(plain, keyOf(HEX))
    const raw = Buffer.from(enc.slice(3), 'base64')
    raw[raw.length - 1] ^= 0x01
    expect(openSecret('v1:' + raw.toString('base64'), keyOf(HEX))).toBeUndefined()
    const tagFlipped = Buffer.from(enc.slice(3), 'base64')
    tagFlipped[13] ^= 0x01
    expect(openSecret('v1:' + tagFlipped.toString('base64'), keyOf(HEX))).toBeUndefined()
  })

  it('opens to undefined for the wrong prefix, a truncated body, and garbage', () => {
    expect(openSecret(plain, keyOf(HEX))).toBeUndefined() // a plaintext key is never "opened"
    expect(openSecret('v2:' + Buffer.alloc(40).toString('base64'), keyOf(HEX))).toBeUndefined()
    expect(openSecret('v1:', keyOf(HEX))).toBeUndefined()
    expect(openSecret('v1:AAAA', keyOf(HEX))).toBeUndefined()
    expect(openSecret('v1:%%%not base64%%%', keyOf(HEX))).toBeUndefined()
  })
})
