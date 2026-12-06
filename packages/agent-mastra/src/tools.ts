/**
 * 工具适配：把现有结构化出版工具（agent-tools）包装成 Mastra Tool。
 *
 * 业务实现完全复用，Agent 仍然只能通过这些工具操作结构化版面数据；
 * 这里只负责 schema、审批标记、执行上下文注入与时间线事件。
 */
import { createTool } from '@mastra/core/tools'
import type { AgentTimelineEvent } from '@pressroom/agent-core'
import { HIGH_RISK_TOOLS } from '@pressroom/agent-tools'
import type { AgentToolDefinition, ToolContext } from '@pressroom/agent-tools'
import { createId, nowIso } from '@pressroom/shared'

export interface MastraToolOptions {
  /** 每次执行都重新取上下文：项目状态在暂停 / 人工接管期间会被改写 */
  getContext: () => ToolContext
  /** 额外需要人工审批的工具名 */
  requireApproval?: string[]
  /**
   * 审批策略：
   * - mastra（默认）：高风险工具走 Mastra 原生 tool approval（流里挂起）；
   * - context：不做工具级挂起，由工具内部调用 ctx.requestApproval（工作流模式用，避免双重审批）。
   */
  approvalPolicy?: 'mastra' | 'context'
  /** 工具调用摘要进时间线（子 Agent 的工具调用不会出现在主流程里，必须自己发） */
  emit?: (event: AgentTimelineEvent) => void
}

const MAX_DETAIL = 600

function compact(value: unknown, max = MAX_DETAIL): string {
  let text: string
  try {
    text = JSON.stringify(value) ?? String(value)
  } catch {
    text = String(value)
  }
  return text.length <= max ? text : `${text.slice(0, max)}…（已截断）`
}

export function createMastraTools(
  definitions: readonly AgentToolDefinition[],
  options: MastraToolOptions
): Record<string, unknown> {
  const approval = new Set([...HIGH_RISK_TOOLS, ...(options.requireApproval ?? [])])
  const useMastraApproval = (options.approvalPolicy ?? 'mastra') === 'mastra'
  const tools: Record<string, unknown> = {}

  for (const definition of definitions) {
    tools[definition.name] = createTool({
      id: definition.name,
      description: definition.description,
      // 工具入参 schema 原样复用（zod），保持既有校验与别名容错
      inputSchema: definition.input as never,
      requireApproval:
        useMastraApproval &&
        (definition.requiresApproval === true || approval.has(definition.name)),
      execute: async (input: unknown) => {
        const emit = options.emit
        emit?.({
          id: createId('evt'),
          at: nowIso(),
          kind: 'tool',
          title: `调用 ${definition.name}`,
          detail: compact(input, 300),
          status: 'running',
          raw: { tool: definition.name, input }
        })
        try {
          const result = await definition.execute(input as never, options.getContext())
          emit?.({
            id: createId('evt'),
            at: nowIso(),
            kind: 'tool',
            title: `${definition.name} 完成`,
            detail: compact(result),
            status: 'done',
            raw: { tool: definition.name, input, result }
          })
          return result
        } catch (error) {
          emit?.({
            id: createId('evt'),
            at: nowIso(),
            kind: 'error',
            title: `${definition.name} 失败`,
            detail: error instanceof Error ? error.message : String(error),
            status: 'failed',
            raw: { tool: definition.name, input }
          })
          throw error
        }
      }
    })
  }

  return tools
}
