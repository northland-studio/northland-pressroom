import type { ToolEvent } from '@pressroom/agent-tools'

/**
 * Agent 时间线事件：工具事件 + 唯一 id 与时间戳。
 *
 * 运行时由 Mastra 产生（`@pressroom/agent-mastra`），这里只保留跨包共享的类型契约。
 */
export interface AgentTimelineEvent extends ToolEvent {
  id: string
  at: string
}
