/**
 * Mastra stream chunk → Agent Timeline 事件。
 *
 * 普通模式只展示任务、步骤、工具摘要与待人工处理事项；
 * 调试模式需要的原始数据放在 raw 里，由渲染层决定是否展示。
 */
import type { AgentTimelineEvent } from '@pressroom/agent-core'
import { createId, nowIso } from '@pressroom/shared'

interface StreamChunk {
  type?: string
  payload?: Record<string, unknown>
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

function event(init: Omit<AgentTimelineEvent, 'id' | 'at'>): AgentTimelineEvent {
  return { id: createId('evt'), at: nowIso(), ...init }
}

function messageOf(value: unknown): string {
  return value instanceof Error ? value.message : String(value)
}

/** 返回 null 表示该 chunk 不需要进时间线（例如 token 级增量） */
export function chunkToTimelineEvent(chunk: unknown): AgentTimelineEvent | null {
  const { type, payload } = (chunk ?? {}) as StreamChunk
  if (typeof type !== 'string' || payload === undefined) return null

  switch (type) {
    case 'tool-call':
      return event({
        kind: 'tool',
        title: `调用 ${String(payload['toolName'] ?? '未知工具')}`,
        detail: compact(payload['args'], 300),
        status: 'running',
        raw: payload
      })
    case 'tool-result': {
      const isError = payload['isError'] === true
      return event({
        kind: 'tool',
        title: `${String(payload['toolName'] ?? '工具')} ${isError ? '失败' : '完成'}`,
        detail: compact(payload['result']),
        status: isError ? 'failed' : 'done',
        raw: payload
      })
    }
    case 'tool-call-approval':
    case 'tool-call-suspended':
      return event({
        kind: 'approval',
        title: `需要确认：${String(payload['toolName'] ?? '工具')}`,
        detail: compact(payload['args'], 300),
        status: 'pending',
        raw: { id: payload['toolCallId'], toolName: payload['toolName'], args: payload['args'] }
      })
    case 'step-start':
      return event({
        kind: 'step',
        title: '模型推理',
        detail: payload['modelId'] === undefined ? undefined : String(payload['modelId']),
        status: 'running',
        raw: { modelId: payload['modelId'], provider: payload['provider'] }
      })
    case 'step-finish':
      return event({
        kind: 'model',
        title: '模型调用完成',
        detail: compact({
          reason: payload['stepResult'],
          usage: payload['totalUsage']
        }),
        status: 'done',
        raw: payload
      })
    case 'error':
      return event({
        kind: 'error',
        title: '模型调用失败',
        detail: messageOf(payload['error']),
        status: 'failed',
        raw: payload
      })
    default:
      return null
  }
}
