import type { AgentStatus } from '@pressroom/publication-schema'

/**
 * Agent 状态机（REQUIRE 三十二）。
 * Pause 后必须停止新的 Tool Call；恢复时必须重新读取当前 project state。
 */
export const AGENT_TRANSITIONS: Record<AgentStatus, AgentStatus[]> = {
  idle: ['planning', 'running', 'cancelled'],
  planning: ['running', 'waiting_human', 'paused', 'failed', 'cancelled'],
  running: ['waiting_human', 'paused', 'completed', 'failed', 'cancelled'],
  waiting_human: ['running', 'resuming', 'paused', 'cancelled', 'failed'],
  paused: ['resuming', 'cancelled'],
  resuming: ['planning', 'running', 'waiting_human', 'paused', 'failed', 'cancelled'],
  completed: ['idle', 'planning'],
  failed: ['idle', 'planning', 'cancelled'],
  cancelled: ['idle']
}

export function canTransition(from: AgentStatus, to: AgentStatus): boolean {
  return AGENT_TRANSITIONS[from].includes(to)
}

export function assertTransition(from: AgentStatus, to: AgentStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`非法 Agent 状态迁移：${from} → ${to}`)
  }
}

/** Human Takeover 期间 Agent 不得修改画布 */
export function isHumanControlled(status: AgentStatus): boolean {
  return status === 'paused'
}
