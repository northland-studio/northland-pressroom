/**
 * MastraHost：Northland Pressroom 的 Agent Runtime（基于 Mastra）。
 *
 * 两种运行模式：
 * - agent（默认）：总编辑作为 supervisor 自由委派，可跳过 / 回退任意环节；
 * - workflow：标准出版流程（计划 → 素材 → 排版 → 人工审阅 → 收尾），审阅用 suspend/resume。
 *
 * 共同约束：
 * - 项目状态由调用方持有（getContext 每次重新读取），暂停 / 人工接管期间的编辑不会被覆盖；
 * - 人工确认有两条真实通路：Mastra 原生 tool approval，以及工具内部调用 ctx.requestApproval；
 * - 审批快照存 LibSQL，可跨重启恢复。
 */
import { Mastra } from '@mastra/core'
import type { Agent } from '@mastra/core/agent'
import { InMemoryStore } from '@mastra/core/storage'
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
import { createPublicationWorkflow } from './workflows'

export interface MastraHostDeps {
  /** 每次工具执行都重新取上下文：项目状态在暂停 / 接管期间会被改写 */
  getContext: () => ToolContext
  emit: (event: AgentTimelineEvent) => void
  /** LibSQL 存储文件路径；缺省用内存存储（审批快照不跨重启保留） */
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
  /** agent：总编辑自由编排；workflow：标准出版流程 + 人工审阅 */
  mode?: 'agent' | 'workflow'
}

interface PendingApproval {
  toolName: string
  resolve: (decision: { approved: boolean; reason?: string }) => void
}

interface StreamLike {
  fullStream: AsyncIterable<unknown>
  runId?: string
  result?: Promise<{ status?: string }>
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
  private workflowRun: { cancel?: () => Promise<void> } | null = null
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
    const mode = options.mode ?? 'agent'
    const tools = createMastraTools(this.deps.tools ?? AGENT_TOOLS, {
      getContext: () => this.wrapContext(layout),
      emit: this.deps.emit,
      approvalPolicy: mode === 'workflow' ? 'context' : 'mastra'
    })
    const model = createDeepSeekModel({
      apiKey: options.apiKey,
      model: options.model,
      baseUrl: options.baseUrl
    })
    const roles = createRoleAgents({ model, tools, skills })
    const workflow =
      mode === 'workflow'
        ? createPublicationWorkflow({
            editor: roles.editor,
            editorial: roles.editorial,
            design: roles.design,
            emit: (event) => this.deps.emit(event),
            maxSteps: options.maxSteps
          })
        : null

    // 审批与挂起依赖快照：workflow 必须注册到 Mastra 实例才能拿到 storage
    const mastra = new Mastra({
      agents: {
        'editor-agent': roles.editor,
        'editorial-agent': roles.editorial,
        'design-agent': roles.design
      },
      workflows: workflow === null ? undefined : ({ 'publication-workflow': workflow } as never),
      storage:
        this.deps.storageUrl === undefined
          ? new InMemoryStore()
          : new LibSQLStore({ id: 'pressroom-mastra', url: this.deps.storageUrl })
    })
    this.agent = mastra.getAgentById('editor-agent') as Agent
    this.running = true
    this.abort = new AbortController()
    this.emit({ kind: 'state', title: 'Agent 状态：planning' })

    if (workflow !== null) {
      const registered = mastra.getWorkflow('publication-workflow') as unknown as {
        createRun: () => Promise<{
          runId?: string
          stream: (input: { inputData: unknown }) => unknown
          resume: (input: { step?: string; resumeData: unknown }) => unknown
        }>
      }
      const run = await registered.createRun()
      this.workflowRun = run as unknown as { cancel?: () => Promise<void> }
      const stream = run.stream({ inputData: { goal } }) as StreamLike
      void this.consumeWorkflow(run, stream).finally(() => this.finish())
      return { runId: run.runId ?? '' }
    }

    const stream = (await this.agent.stream(goal, {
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
    } as never)) as unknown as StreamLike

    void this.consumeAgent(stream, stream.runId ?? '').finally(() => this.finish())
    return { runId: stream.runId ?? '' }
  }

  /** 暂停 / 停止：中止当前流；已挂起的审批一并拒绝 */
  stop(reason: 'paused' | 'cancelled' = 'cancelled'): void {
    this.running = false
    this.abort?.abort(new Error(reason))
    const cancel = this.workflowRun?.cancel
    if (cancel) void Promise.resolve(cancel.call(this.workflowRun)).catch(() => undefined)
    this.workflowRun = null
    for (const pending of this.pending.values()) pending.resolve({ approved: false, reason })
    this.pending.clear()
  }

  /** 人工决定：工具调用审批、工具内部审批、工作流审阅都用这一个入口 */
  approve(requestId: string, approved: boolean, reason?: string): void {
    const pending = this.pending.get(requestId)
    if (!pending) return
    this.pending.delete(requestId)
    pending.resolve({ approved, reason })
    this.emit({
      kind: 'approval',
      title: `${pending.toolName}：${approved ? '人工已批准' : '人工已拒绝'}`,
      detail: reason,
      status: approved ? 'done' : 'failed',
      raw: { id: requestId, approved }
    })
  }

  // ------------------------------------------------------------------ 内部

  private emit(event: Omit<AgentTimelineEvent, 'id' | 'at'>): void {
    this.deps.emit({ id: createId('evt'), at: nowIso(), ...event })
  }

  private finish(): void {
    this.running = false
    this.abort = null
    this.workflowRun = null
  }

  /** 注入版式提示，并把工具内部的 requestApproval 变成真实挂起 */
  private wrapContext(layout: ReturnType<typeof resolveLayoutHint>): ToolContext {
    const base = this.deps.getContext()
    return {
      ...base,
      layout,
      emit: (event) => this.deps.emit({ id: createId('evt'), at: nowIso(), ...event }),
      requestApproval: async (request) => {
        const requestId = createId('appr')
        this.emit({
          kind: 'approval',
          title: `需要确认：${request.title}`,
          detail: request.message,
          status: 'pending',
          raw: { id: requestId, ...request }
        })
        const decision = await this.waitForApproval(requestId, request.title)
        return decision.approved
      }
    }
  }

  private async consumeAgent(stream: StreamLike, runId: string): Promise<void> {
    this.emit({ kind: 'state', title: 'Agent 状态：running' })
    let current = stream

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
        // 等待期间被暂停 / 停止：不再续跑，直接收尾
        if (!this.running) break
        this.emit({ kind: 'state', title: 'Agent 状态：running' })
        const next = decision.approved
          ? await this.agent.approveToolCall({ runId, toolCallId: approval.toolCallId })
          : await this.agent.declineToolCall({
              runId,
              toolCallId: approval.toolCallId,
              reason: decision.reason ?? '人工拒绝'
            })
        current = next as unknown as StreamLike
      }
      this.emit({ kind: 'state', title: 'Agent 状态：completed' })
    } catch (error) {
      this.reportFailure(error)
    }
  }

  private async consumeWorkflow(
    run: { resume: (input: { step?: string; resumeData: unknown }) => unknown },
    stream: StreamLike
  ): Promise<void> {
    this.emit({ kind: 'state', title: 'Agent 状态：running' })
    let current: StreamLike | null = stream

    try {
      while (current !== null) {
        let summary = ''
        for await (const chunk of current.fullStream) {
          const timelineEvent = chunkToTimelineEvent(chunk)
          if (timelineEvent) this.deps.emit(timelineEvent)
          const payload = (chunk as { payload?: Record<string, unknown> }).payload
          const suspendPayload = payload?.['suspendPayload'] as { summary?: string } | undefined
          if (typeof suspendPayload?.summary === 'string') summary = suspendPayload.summary
        }
        const result = current.result === undefined ? undefined : await current.result
        if (result?.status !== 'suspended') break

        this.emit({ kind: 'state', title: 'Agent 状态：waiting_human（人工审阅）' })
        // 工作流审阅不走工具审批 chunk，pending 事件由这里补发，渲染层才能给出「允许 / 拒绝」
        this.emit({
          kind: 'approval',
          title: '需要确认：人工审阅',
          detail: summary.length > 0 ? summary : undefined,
          status: 'pending',
          raw: { id: 'review', toolName: '人工审阅' }
        })
        const decision = await this.waitForApproval('review', '人工审阅')
        // 等待期间被暂停 / 停止：run 已取消，不再 resume
        if (!this.running) break
        this.emit({ kind: 'state', title: 'Agent 状态：running' })
        const next = run.resume({
          step: 'review',
          resumeData: { approved: decision.approved, note: decision.reason }
        })
        current = isStreamLike(next) ? next : null
        if (current === null) {
          await Promise.resolve(next)
          break
        }
      }
      this.emit({ kind: 'state', title: 'Agent 状态：completed' })
    } catch (error) {
      this.reportFailure(error)
    }
  }

  private reportFailure(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    const aborted = message === 'paused' || message === 'cancelled'
    this.emit({
      kind: aborted ? 'state' : 'error',
      title: aborted ? `Agent 状态：${message}` : 'Agent 运行失败',
      detail: aborted ? undefined : message,
      status: aborted ? 'skipped' : 'failed'
    })
  }

  private waitForApproval(
    requestId: string,
    toolName: string
  ): Promise<{ approved: boolean; reason?: string }> {
    return new Promise((resolve) => {
      this.pending.set(requestId, { toolName, resolve })
    })
  }
}

function isStreamLike(value: unknown): value is StreamLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { fullStream?: unknown }).fullStream === 'object'
  )
}
