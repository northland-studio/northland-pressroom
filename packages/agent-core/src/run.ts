/**
 * 工具预算：ToolContext 的契约字段。
 *
 * 运行循环、步数上限与重试策略由 Mastra（`@mastra/core`）负责，
 * 这里只保留工具自身需要的预算口径（视觉自检轮次、token 上限等）。
 */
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
