import { describe, expect, it } from 'vitest'
import { clamp, createId, err, isNonEmptyString, ok } from './index'

describe('shared', () => {
  it('createId 带前缀且不重复', () => {
    const a = createId('el')
    const b = createId('el')
    expect(a.startsWith('el_')).toBe(true)
    expect(a).not.toBe(b)
  })

  it('clamp 限制范围', () => {
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(-1, 0, 10)).toBe(0)
    expect(clamp(11, 0, 10)).toBe(10)
  })

  it('Result 构造器', () => {
    expect(ok(1)).toEqual({ ok: true, value: 1 })
    expect(err(new Error('x')).ok).toBe(false)
  })

  it('isNonEmptyString', () => {
    expect(isNonEmptyString('a')).toBe(true)
    expect(isNonEmptyString('  ')).toBe(false)
    expect(isNonEmptyString(1)).toBe(false)
  })
})
