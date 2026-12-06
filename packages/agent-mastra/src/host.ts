/**
 * MastraHost：Northland Pressroom 的 Agent Runtime（基于 Mastra）。
 *
 * - Agent / Tools / 审批快照都由 Mastra 管理，本类只负责与桌面端桥接；
 * - 项目状态始终由调用方持有（getContext 每次重新读取），暂停 / 人工接管期间的编辑不会被覆盖；
 * - 高风险工具走 Mastra 原生 tool approval：流里出现 tool-call-approval 时挂起，等待人工决定。
 */
import { Mastra } from '@mastra/core'
import { Agent } from '@mastra/core/agent'
import { LibSQLStore } from '@mastra/libsql'
import type { AgentTimelineEvent } from '@pressroom/agent-core'
import { AGENT_TOOLS } from '@pressroom/agent-tools'
import type { AgentToolDefinition, ToolContext } from '@pressroom/agent-tools'
import { createId, nowIso } from '@pressroom/shared'
import { chunkToTimelineEvent } from './events'
import { createDeepSeekModel, deepSeekProviderOptions } from './model'
import { createMastraTools } from './tools'

export interface MastraHostDeps {
  /** 每次工具执行都重新取上下文：项目状态在暂停 / 接管期间会被改写 */
  getContext: () => ToolContext
  emit: (event: AgentTimelineEvent) => void
  /** LibSQL 存储：桌面端传 userData 下的文件，测试用 :memory: */
  storageUrl?: string
  /** 覆盖工具集（测试用） */
  tools?: readonly AgentToolDefinition[]
}

export interface MastraRunOptions {
  apiKey: string
  model: string
  baseUrl?: string
  thinking: boolean
  reasoningEffort: 'low' | 'high' | 'max'
  maxSteps: number
  /** 系统提示：角色职责 + 排版 skill 规范 */
  instructions: string
}

interface PendingApproval {
  toolName: string
  resolve: (decision: { approved: boolean; reason?: string }) => void
}

export class MastraHost {
  private agent: Agent | null = null
  private running = false
  private abort: AbortController | null = null
  private readonly pending = new Map<string, PendingApproval>()

  constructor(private readonly deps: MastraHostDeps) {}

  get isRunning(): boolean {
    return this.running
  }

  /** 启动一次运行；返回 Mastra 的 runId */
  async start(goal: string, options: MastraRunOptions): Promise<{ runId: string }> {
    if (this.running) throw new Error('Agent 已在运行')

    const agent = new Agent({
      id: 'pressroom-agent',
      name: 'Northland Pressroom Agent',
      instructions: options.instructions,
      model: createDeepSeekModel({
        apiKey: options.apiKey,
        model: options.model,
        baseUrl: options.baseUrl
      }) as never,
      tools: createMastraTools(this.deps.tools ?? AGENT_TOOLS, {
        getContext: this.deps.getContext
      }) as never
    })

    // 审批与挂起依赖快照，必须配置 storage
    const mastra = new Mastra({
      agents: { 'pressroom-agent': agent },
      storage: new LibSQLStore({
        id: 'pressroom-mastra',
        url: this.deps.storageUrl ?? ':memory:'
      })
    })
    this.agent = mastra.getAgentById('pressroom-agent') as Agent
    this.running = true
    this.abort = new AbortController()

    const stream = await this.agent.stream(goal, {
      maxSteps: options.maxSteps,
      providerOptions: deepSeekProviderOptions({
        thinking: options.thinking,
        reasoningEffort: options.reasoningEffort
      }),
      abortSignal: this.abort.signal
    } as never)
    const runId = stream.runId

    void this.consume(stream, runId).finally(() => {
      this.running = false
      this.abort = null
    })

    return { runId }
  }

  /** 暂停 / 停止：中止当前流；已挂起的审批一并拒绝 */
  stop(reason: 'paused' | 'cancelled' = 'cancelled'): void {
    this.abort?.abort(new Error(reason))
    for (const pending of this.pending.values()) pending.resolve({ approved: false, reason })
    this.pending.clear()
    this.running = false
  }

  /** 人工对挂起的工具调用做出决定 */
  approve(toolCallId: string, approved: boolean, reason?: string): void {
    const pending = this.pending.get(toolCallId)
    if (!pending) return
    this.pending.delete(toolCallId)
    pending.resolve({ approved, reason })
  }

  // ------------------------------------------------------------------ 内部

  private state(title: string, status: AgentTimelineEvent['status'] = 'done'): void {
    this.deps.emit({ id: createId('evt'), at: nowIso(), kind: 'state', title, status })
  }

  private async consume(stream: unknown, runId: string): Promise<void> {
    this.state('Agent 状态：running')
    let current = stream as {
      fullStream: AsyncIterable<unknown>
      runId: string
    }

    try {
      while (true) {
        let approval: { toolCallId: string; toolName: string } | null = null
        for await (const chunk of current.fullStream) {
          const timelineEvent = chunkToTimelineEvent(chunk)
          if (timelineEvent) this.deps.emit(timelineEvent)
          const type = (chunk as { type?: string }).type
          const payload = (chunk as { payload?: Record<string, unknown> }).payload
          if (type === 'tool-call-approval' && payload?.['toolCallId'] !== undefined) {
            approval = {
              toolCallId: String(payload['toolCallId']),
              toolName: String(payload['toolName'] ?? '工具')
            }
            break
          }
        }
        if (!approval || !this.agent) break

        this.state(`Agent 状态：waiting_human（${approval.toolName}）`)
        const decision = await this.waitForApproval(approval.toolCallId, approval.toolName)
        this.state('Agent 状态：running')
        const next = decision.approved
          ? await this.agent.approveToolCall({
              runId,
              toolCallId: approval.toolCallId
            })
          : await this.agent.declineToolCall({
              runId,
              toolCallId: approval.toolCallId,
              reason: decision.reason ?? '人工拒绝'
            })
        current = next as typeof current
      }
      this.state('Agent 状态：completed')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const aborted = message === 'paused' || message === 'cancelled'
      this.deps.emit({
        id: createId('evt'),
        at: nowIso(),
        kind: aborted ? 'state' : 'error',
        title: aborted ? `Agent 状态：${message}` : 'Agent 运行失败',
        detail: aborted ? undefined : message,
        status: aborted ? 'skipped' : 'failed'
      })
    }
  }

  private waitForApproval(
    toolCallId: string,
    toolName: string
  ): Promise<{ approved: boolean; reason?: string }> {
    return new Promise((resolve) => {
      this.pending.set(toolCallId, { toolName, resolve })
    })
  }
}
