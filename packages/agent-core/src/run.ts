import type { AgentStatus } from '@pressroom/publication-schema'

export interface ToolCallRecord {
  id: string
  tool: string
  input: unknown
  result?: unknown
  error?: string
  startedAt: string
  durationMs?: number
  retryCount: number
  resolution?: 'retried' | 'alternative_tool' | 'human_intervention' | 'unresolved'
}

export interface ModelCallRecord {
  id: string
  model: string
  purpose: 'text' | 'structured' | 'vision'
  promptTokens?: number
  completionTokens?: number
  durationMs?: number
  error?: string
}

export interface AgentStepRecord {
  id: string
  title: string
  status: 'pending' | 'running' | 'done' | 'skipped' | 'failed'
  startedAt?: string
  completedAt?: string
}

/** Agent Observability（REQUIRE 四十九） */
export interface AgentRun {
  runId: string
  projectId: string
  startedAt: string
  completedAt?: string
  status: AgentStatus
  steps: AgentStepRecord[]
  toolCalls: ToolCallRecord[]
  modelCalls: ModelCallRecord[]
  humanInterventions: { at: string; action: string; note?: string }[]
  errors: { at: string; tool?: string; message: string; input?: unknown }[]
  finalChanges?: string[]
}

export interface AgentBudget {
  maxSteps: number
  maxIterations: number
  tokenBudget: number
  visionBudget: number
  retryLimit: number
}

export const DEFAULT_BUDGET: AgentBudget = {
  maxSteps: 40,
  maxIterations: 5,
  tokenBudget: 400_000,
  visionBudget: 5,
  retryLimit: 2
}
