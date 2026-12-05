import { describe, expect, it } from 'vitest'
import { assertTransition, canTransition, isHumanControlled } from './state-machine'

describe('agent-core state machine', () => {
  it('允许 running → paused → resuming → running', () => {
    expect(canTransition('running', 'paused')).toBe(true)
    expect(canTransition('paused', 'resuming')).toBe(true)
    expect(canTransition('resuming', 'running')).toBe(true)
  })

  it('拒绝非法迁移', () => {
    expect(canTransition('paused', 'completed')).toBe(false)
    expect(() => assertTransition('paused', 'completed')).toThrow()
  })

  it('paused 视为人工接管', () => {
    expect(isHumanControlled('paused')).toBe(true)
    expect(isHumanControlled('running')).toBe(false)
  })
})
