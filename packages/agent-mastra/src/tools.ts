/**
 * 工具适配：把现有结构化出版工具（agent-tools）包装成 Mastra Tool。
 *
 * 业务实现完全复用，Agent 仍然只能通过这些工具操作结构化版面数据；
 * 这里只负责 schema、审批标记与执行上下文注入。
 */
import { createTool } from '@mastra/core/tools'
import { HIGH_RISK_TOOLS } from '@pressroom/agent-tools'
import type { AgentToolDefinition, ToolContext } from '@pressroom/agent-tools'

export interface MastraToolOptions {
  /** 每次执行都重新取上下文：项目状态在暂停 / 人工接管期间会被改写 */
  getContext: () => ToolContext
  /** 额外需要人工审批的工具名 */
  requireApproval?: string[]
}

export function createMastraTools(
  definitions: readonly AgentToolDefinition[],
  options: MastraToolOptions
): Record<string, unknown> {
  const approval = new Set([...HIGH_RISK_TOOLS, ...(options.requireApproval ?? [])])
  const tools: Record<string, unknown> = {}

  for (const definition of definitions) {
    tools[definition.name] = createTool({
      id: definition.name,
      description: definition.description,
      // 工具入参 schema 原样复用（zod），保持既有校验与别名容错
      inputSchema: definition.input as never,
      requireApproval: definition.requiresApproval === true || approval.has(definition.name),
      execute: async (input: unknown) => definition.execute(input as never, options.getContext())
    })
  }

  return tools
}
