import { describe, expect, it } from 'vitest'
import { UnsupportedCapabilityError } from './provider'

describe('model-provider', () => {
  it('UnsupportedCapabilityError 携带提供方与能力', () => {
    const error = new UnsupportedCapabilityError('deepseek', 'vision')
    expect(error.message).toContain('deepseek')
    expect(error.message).toContain('vision')
    expect(error.name).toBe('UnsupportedCapabilityError')
  })
})
