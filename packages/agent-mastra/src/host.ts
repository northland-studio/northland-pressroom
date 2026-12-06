/**
 * MastraHost：Northland Pressroom 的 Agent Runtime（基于 Mastra）。
 *
 * - Agent / Tools / 审批快照都由 Mastra 管理，本类只负责与桌面端桥接；
 * - 总编辑（editor）作为 supervisor 运行，按需把任务委派给采编与美术排版；
 * - 项目状态始终由调用方持有（getContext 每次重新读取），暂停 / 人工接管期间的编辑不会被覆盖；
 * - 高风险工具走 Mastra 原生 tool approval：流里出现 tool-call-approval 时挂起，等待人工决定。
 */
import { Mastra } from '@mastra/core'
import type { Agent } from '@mastra/core/agent'
import { LibSQLStore } from '@mastra/libsql'
import type { AgentSkill, AgentTimelineEvent } from '@pressroom/agent-core'
import { resolveLayoutHint } from '@pressroom/agent-core'
import { AGENT_TOOLS } from '@pressroom/agent-tools'
import type { AgentToolDefinition, ToolContext } from '@pressroom/agent-tools'
import { createId, nowIso } from '@pressroom/shared'
import { createRoleAgents } from './agents'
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
  /** 追加的排版 skill */
  skills?: readonly AgentSkill[]
}

interface PendingApproval {
  toolName: string
  resolve: (decision: { approved: boolean; reason?: string }) => void
}

const MAX_DETAIL = 400

function compact(value: unknown, max = MAX_DETAIL): string {
  let text: string
  try {
    text = JSON.stringify(value) ?? String(value)
  } catch {
    text = String(value)
  }
  return text.length <= max ? text : `${text.slice(0, max)}…（已截断）`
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

    const skills = options.skills ?? []
    const layout = resolveLayoutHint(skills)
    const tools = createMastraTools(this.deps.tools ?? AGENT_TOOLS, {
      getContext: () => ({ ...this.deps.getContext(), layout }),
      emit: this.deps.emit
    })
    const model = createDeepSeekModel({
      apiKey: options.apiKey,
      model: options.model,
      baseUrl: options.baseUrl
    })
    const roles = createRoleAgents({ model, tools, skills })

    // 审批与挂起依赖快照，必须配置 storage
    const mastra = new Mastra({
      agents: {
        'editor-agent': roles.editor,
        'editorial-agent': roles.editorial,
        'design-agent': roles.design
      },
      storage: new LibSQLStore({
        id: 'pressroom-mastra',
        url: this.deps.storageUrl ?? ':memory:'
      })
    })
    this.agent = mastra.getAgentById('editor-agent') as Agent
    this.running = true
    this.abort = new AbortController()

    this.emit({ kind: 'state', title: 'Agent 状态：planning' })
    const stream = await this.agent.stream(goal, {
      maxSteps: options.maxSteps,
      providerOptions: deepSeekProviderOptions({
        thinking: options.thinking,
        reasoningEffort: options.reasoningEffort
      }),
      abortSignal: this.abort.signal,
      delegation: {
        onDelegationStart: (context: { primitiveId?: string; prompt?: string }) => {
          this.emit({
            kind: 'step',
            title: `委派 ${String(context.primitiveId ?? '子 Agent')}`,
            detail: compact(context.prompt, 300),
            status: 'running',
            raw: context
          })
        },
        onDelegationComplete: (context: {
          primitiveId?: string
          result?: { text?: string }
          success?: boolean
        }) => {
          const ok = context.success !== false
          this.emit({
            kind: 'step',
            title: `${String(context.primitiveId ?? '子 Agent')} ${ok ? '完成' : '失败'}`,
            detail: compact(context.result?.text, 300),
            status: ok ? 'done' : 'failed',
            raw: context
          })
        }
      }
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

  private emit(event: Omit<AgentTimelineEvent, 'id' | 'at'>): void {
    this.deps.emit({ id: createId('evt'), at: nowIso(), ...event })
  }

  private async consume(stream: unknown, runId: string): Promise<void> {
    this.emit({ kind: 'state', title: 'Agent 状态：running' })
    let current = stream as { fullStream: AsyncIterable<unknown>; runId: string }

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

        this.emit({ kind: 'state', title: `Agent 状态：waiting_human（${approval.toolName}）` })
        const decision = await this.waitForApproval(approval.toolCallId, approval.toolName)
        this.emit({ kind: 'state', title: 'Agent 状态：running' })
        const next = decision.approved
          ? await this.agent.approveToolCall({ runId, toolCallId: approval.toolCallId })
          : await this.agent.declineToolCall({
              runId,
              toolCallId: approval.toolCallId,
              reason: decision.reason ?? '人工拒绝'
            })
        current = next as typeof current
      }
      this.emit({ kind: 'state', title: 'Agent 状态：completed' })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const aborted = message === 'paused' || message === 'cancelled'
      this.emit({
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
