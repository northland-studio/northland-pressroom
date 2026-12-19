/**
 * MastraHost：Northland Pressroom 的 Agent Runtime（基于 Mastra）。
 *
 * 两种运行模式：
 * - agent（默认）：总编辑作为 supervisor 自由委派，可跳过 / 回退任意环节；
 * - workflow：标准出版流程（计划 → 素材 → 排版 → 人工审阅 → 收尾），审阅用 suspend/resume。
 *
 * 共同约束：
 * - 项目状态由调用方持有（getContext 每次重新读取），暂停 / 人工接管期间的编辑不会被覆盖；
 * - 人工确认有三条真实通路：Mastra 原生 tool approval、工具内部 ctx.requestApproval、工作流审阅；
 * - 传入 stateDir 时，执行快照 / 挂起状态 / 审批记录写入本地 LibSQL + 运行日志，
 *   应用重启后 restore() 能把挂起的运行与待审批项重新挂回时间线。
 */
import { Mastra } from '@mastra/core'
import type { Agent } from '@mastra/core/agent'
import { InMemoryStore } from '@mastra/core/storage'
import type { AgentSkill, AgentTimelineEvent } from '@pressroom/agent-core'
import { resolveLayoutHint } from '@pressroom/agent-core'
import { AGENT_TOOLS } from '@pressroom/agent-tools'
import type { AgentToolDefinition, ToolContext } from '@pressroom/agent-tools'
import type { AgentStatus } from '@pressroom/publication-schema'
import { createId, nowIso } from '@pressroom/shared'
import { createRoleAgents } from './agents'
import { chunkToTimelineEvent } from './events'
import { AgentJournal, JournalVersionError } from './journal'
import type { JournalApprovalKind, JournalRunStatus } from './journal'
import { createDeepSeekModel, deepSeekProviderOptions } from './model'
import { openAgentStorage } from './storage'
import type { AgentStorageHandle } from './storage'
import { createMastraTools } from './tools'
import { createPublicationWorkflow } from './workflows'

export interface MastraHostDeps {
  /** 每次工具执行都重新取上下文：项目状态在暂停 / 接管期间会被改写 */
  getContext: () => ToolContext
  emit: (event: AgentTimelineEvent) => void
  /** 运行状态变化：桌面端用它同步 project.agentState 并推送给渲染层 */
  onState?: (state: { status: AgentStatus; runId?: string; currentStep?: string }) => void
  /**
   * 本地状态目录（桌面端：userData/agent-state）。
   * 缺省用内存存储：审批快照与挂起状态不跨重启保留。
   */
  stateDir?: string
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

export interface RestoreSummary {
  /** 上次异常退出时仍在运行、无法续跑的运行数 */
  interrupted: number
  /** 重新挂回时间线的待审批项数量 */
  approvals: number
  /** 状态库是否可用（不可用时本次运行退回内存存储） */
  persistent: boolean
}

interface PendingApproval {
  toolName: string
  runId: string
  resolve: (decision: { approved: boolean; reason?: string }) => void
}

interface RestoredApproval {
  id: string
  kind: JournalApprovalKind
  runId: string
  toolCallId?: string
  toolName: string
}

interface StreamLike {
  fullStream: AsyncIterable<unknown>
  runId?: string
  result?: Promise<{ status?: string }>
}

interface WorkflowRunHandle {
  runId?: string
  stream(input: { inputData: unknown }): unknown
  resumeStream(input: { step?: string; resumeData: unknown }): unknown
  cancel?(): Promise<void>
}

interface WorkflowHandle {
  createRun(input?: { runId?: string }): Promise<WorkflowRunHandle>
  listWorkflowRuns(input?: { workflowName?: string }): Promise<{ runs: unknown[] }>
}

interface Runtime {
  mastra: Mastra
  agent: Agent
  workflow: WorkflowHandle
  options: MastraRunOptions
}

const MAX_DETAIL = 400
const CONTINUE_GOAL =
  '上次运行在等待人工确认时被中断，无法续跑。请重新读取当前项目状态，继续完成尚未完成的工作。'

function compact(value: unknown, max = MAX_DETAIL): string {
  let text: string
  try {
    text = JSON.stringify(value) ?? String(value)
  } catch {
    text = String(value)
  }
  return text.length <= max ? text : `${text.slice(0, max)}…（已截断）`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** 本次运行的 token 统计 */
interface RunUsage {
  /** 模型调用轮次（主 Agent + 子 Agent） */
  rounds: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  reasoningTokens: number
  cachedTokens: number
  /** 最近一次调用的上下文大小（优先用真实 prompt tokens，缺失时按字符估算） */
  contextTokens: number
  estimated: boolean
}

function emptyUsage(): RunUsage {
  return {
    rounds: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
    cachedTokens: 0,
    contextTokens: 0,
    estimated: true
  }
}

function pickNumber(source: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return undefined
}

interface UsageFragment {
  prompt?: number
  completion?: number
  total?: number
  reasoning?: number
  cached?: number
}

function usageFrom(source: unknown): UsageFragment {
  if (!isRecord(source)) return {}
  const completionDetails = source['completion_tokens_details']
  const promptDetails = source['prompt_tokens_details']
  return {
    prompt: pickNumber(source, ['prompt_tokens', 'inputTokens', 'input_tokens', 'promptTokens']),
    completion: pickNumber(source, [
      'completion_tokens',
      'outputTokens',
      'output_tokens',
      'completionTokens'
    ]),
    total: pickNumber(source, ['total_tokens', 'totalTokens']),
    reasoning:
      pickNumber(source, ['reasoning_tokens', 'reasoningTokens']) ??
      (isRecord(completionDetails) ? pickNumber(completionDetails, ['reasoning_tokens']) : undefined),
    cached:
      pickNumber(source, ['cached_tokens', 'prompt_cache_hit_tokens', 'cachedInputTokens']) ??
      (isRecord(promptDetails) ? pickNumber(promptDetails, ['cached_tokens']) : undefined)
  }
}

/** Mastra 把 usage 放在 output.usage / metadata.usage / totalUsage 等多个位置，这里逐一尝试 */
function readUsage(payload?: Record<string, unknown>): UsageFragment {
  if (!payload) return {}
  const output = payload['output']
  const metadata = payload['metadata']
  const candidates: unknown[] = []
  if (isRecord(output)) {
    candidates.push(output['usage'])
    if (isRecord(output['usage'])) candidates.push((output['usage'] as Record<string, unknown>)['raw'])
  }
  if (isRecord(metadata)) candidates.push(metadata['usage'])
  candidates.push(payload['totalUsage'], payload['usage'])

  for (const candidate of candidates) {
    const usage = usageFrom(candidate)
    if (usage.prompt !== undefined || usage.completion !== undefined || usage.total !== undefined) {
      return usage
    }
  }
  return {}
}

/** 从 OpenAI 兼容流的 providerMetadata 里取思考内容（不同 provider 字段名不同） */
function reasoningFromProviderMetadata(payload?: Record<string, unknown>): string {
  if (!payload) return ''
  const direct = payload['reasoning_content'] ?? payload['reasoningContent']
  if (typeof direct === 'string') return direct
  const meta = payload['providerMetadata']
  if (!isRecord(meta)) return ''
  for (const value of Object.values(meta)) {
    if (!isRecord(value)) continue
    const content = value['reasoning_content'] ?? value['reasoningContent'] ?? value['reasoning']
    if (typeof content === 'string') return content
  }
  return ''
}

/** text-delta 里可能同时包含思考前缀，避免重复计入正文 */
function stripReasoning(text: string, reasoning: string): string {
  if (reasoning.length === 0) return text
  return text.startsWith(reasoning) ? text.slice(reasoning.length) : text
}

/** 从存储快照里找出挂起步骤的 suspendPayload.summary（工作流审阅摘要） */
function suspendedSummary(snapshot: unknown): string | undefined {
  if (!isRecord(snapshot)) return undefined
  const context = snapshot['context']
  if (!isRecord(context)) return undefined
  for (const value of Object.values(context)) {
    if (!isRecord(value)) continue
    const payload = value['suspendPayload']
    if (isRecord(payload) && typeof payload['summary'] === 'string') return payload['summary']
  }
  return undefined
}

function snapshotStatus(snapshot: unknown): string | undefined {
  if (typeof snapshot === 'string') {
    try {
      return snapshotStatus(JSON.parse(snapshot))
    } catch {
      return undefined
    }
  }
  return isRecord(snapshot) && typeof snapshot['status'] === 'string'
    ? snapshot['status']
    : undefined
}

export class MastraHost {
  private agent: Agent | null = null
  private runtime: Runtime | null = null
  private running = false
  private abort: AbortController | null = null
  private workflowRun: WorkflowRunHandle | null = null
  private storage: AgentStorageHandle | null = null
  private journal: AgentJournal | null = null
  private currentRunId = ''
  private stopReason: 'paused' | 'cancelled' | null = null
  private restoring = false
  private resuming = false
  private reasoningText = ''
  private outputText = ''
  private runToolCalls = 0
  private runEdits = 0
  private runErrors = 0
  private usage: RunUsage = emptyUsage()
  /** 子 Agent（委派）流的思考 / 输出缓冲，按 agent + runId 分组 */
  private readonly delegated = new Map<
    string,
    { reasoning: string; output: string; agent: string }
  >()
  private readonly pending = new Map<string, PendingApproval>()
  private readonly restored = new Map<string, RestoredApproval>()

  constructor(private readonly deps: MastraHostDeps) {}

  /** 事件推送绝不能把主进程带崩：窗口已销毁时 webContents.send 会抛异常 */
  private push(event: AgentTimelineEvent): void {
    try {
      this.deps.emit(event)
    } catch (error) {
      console.error('[agent] 事件推送失败', error)
    }
  }

  /** 上报运行状态：桌面端据此同步 project.agentState */
  private setState(status: AgentStatus, currentStep?: string): void {
    try {
      this.deps.onState?.({
        status,
        runId: this.currentRunId || undefined,
        currentStep
      })
    } catch (error) {
      console.error('[agent] 状态上报失败', error)
    }
  }

  /**
   * 把一个 stream chunk 变成 0~1 条时间线事件。
   *
   * 推理与输出是增量 chunk：这里按块累积，结束（或流收尾）时一次性发出，
   * 避免几百条 delta 事件刷屏；渲染层把它们渲染成可展开 / 收回的折叠块。
   */
  private collect(chunk: unknown): AgentTimelineEvent[] {
    const type = (chunk as { type?: string }).type
    const payload = (chunk as { payload?: Record<string, unknown> }).payload
    const text = typeof payload?.['text'] === 'string' ? payload['text'] : ''

    // Mastra 在不同模型下会发「完整 reasoning 块」或「reasoning-delta 增量」两种形状
    if (type === 'reasoning' || type === 'reasoning-delta') {
      this.reasoningText += text
      return []
    }
    if (type === 'reasoning-start') {
      this.reasoningText = ''
      return []
    }
    if (type === 'reasoning-end') return this.flushFold('reasoning')
    if (type === 'text-start') return []
    if (type === 'text-delta') {
      // OpenAI 兼容流有时把思考内容挂在 providerMetadata 里
      const reasoning = reasoningFromProviderMetadata(payload)
      if (reasoning.length > 0) this.reasoningText += reasoning
      this.outputText += stripReasoning(text, reasoning)
      return []
    }
    if (type === 'text-end') return this.flushFold('output')

    // 委派：子 Agent 的完整流通过 tool-output 透传，思考过程必须在这里捞出来
    if (type === 'tool-output') {
      const output = payload?.['output']
      const toolName = typeof payload?.['toolName'] === 'string' ? payload['toolName'] : '子 Agent'
      if (isRecord(output) && typeof output['type'] === 'string') {
        return this.collectDelegated(output, toolName)
      }
      return []
    }

    if (type === 'step-start') {
      this.usage.rounds += 1
      this.updateContextEstimate(payload)
    }

    // 进入新步骤前先把上一段思考刷出去，避免与后续事件顺序错乱
    const flushed =
      type === 'step-start' || type === 'step-finish' ? this.flushFold('reasoning') : []
    if (type === 'step-finish' || type === 'finish') this.collectUsage(payload)
    const timelineEvent = chunkToTimelineEvent(chunk)
    if (timelineEvent === null) return flushed
    this.countEvent(timelineEvent)
    return [...flushed, timelineEvent]
  }

  /** 子 Agent 流：只保留思考与输出，转成可折叠事件 */
  private collectDelegated(output: Record<string, unknown>, agent: string): AgentTimelineEvent[] {
    const type = String(output['type'])
    const payload = isRecord(output['payload']) ? output['payload'] : undefined
    const runId = typeof output['runId'] === 'string' ? output['runId'] : ''
    const key = `${agent}:${runId}`
    const buffer = this.delegated.get(key) ?? { reasoning: '', output: '', agent }
    this.delegated.set(key, buffer)
    const text = typeof payload?.['text'] === 'string' ? payload['text'] : ''

    if (type === 'step-start') {
      this.usage.rounds += 1
      this.updateContextEstimate(payload)
      return []
    }
    if (type === 'step-finish' || type === 'finish') {
      this.collectUsage(payload)
      return []
    }
    if (type === 'reasoning-start') {
      buffer.reasoning = ''
      return []
    }
    if (type === 'reasoning' || type === 'reasoning-delta') {
      buffer.reasoning += text
      return []
    }
    if (type === 'reasoning-end') return this.flushDelegated(key, 'reasoning')
    if (type === 'text-start') return []
    if (type === 'text-delta') {
      buffer.output += text
      return []
    }
    if (type === 'text-end') return this.flushDelegated(key, 'output')
    return []
  }

  private flushDelegated(key: string, kind: 'reasoning' | 'output'): AgentTimelineEvent[] {
    const buffer = this.delegated.get(key)
    if (!buffer) return []
    const text = (kind === 'reasoning' ? buffer.reasoning : buffer.output).trim()
    if (kind === 'reasoning') buffer.reasoning = ''
    else buffer.output = ''
    if (text.length === 0) return []
    const label = buffer.agent.replace(/^agent-/, '')
    return [
      {
        id: createId('evt'),
        at: nowIso(),
        kind: 'model',
        title: kind === 'reasoning' ? `${label} 思考过程` : `${label} 输出`,
        detail: text,
        status: 'done',
        raw: { fold: true, foldKind: kind, kind, text, delegated: true, agent: buffer.agent }
      }
    ]
  }

  /** 没有真实 usage 时，用请求体里的消息长度估算上下文规模 */
  private updateContextEstimate(payload?: Record<string, unknown>): void {
    if (!this.usage.estimated) return
    const request = payload?.['request']
    if (!isRecord(request)) return
    const body = request['body']
    if (!isRecord(body)) return
    const messages = body['messages']
    if (!Array.isArray(messages)) return
    let chars = 0
    for (const message of messages) {
      try {
        chars += JSON.stringify(message).length
      } catch {
        // 忽略无法序列化的消息
      }
    }
    this.usage.contextTokens = Math.round(chars / 3)
  }

  private collectUsage(payload?: Record<string, unknown>): void {
    const usage = readUsage(payload)
    if (usage.prompt === undefined && usage.completion === undefined && usage.total === undefined) {
      return
    }
    if (usage.prompt !== undefined) {
      this.usage.promptTokens += usage.prompt
      this.usage.contextTokens = usage.prompt
      this.usage.estimated = false
    }
    if (usage.completion !== undefined) this.usage.completionTokens += usage.completion
    if (usage.reasoning !== undefined) this.usage.reasoningTokens += usage.reasoning
    if (usage.cached !== undefined) this.usage.cachedTokens += usage.cached
    this.usage.totalTokens +=
      usage.total ?? (usage.prompt ?? 0) + (usage.completion ?? 0)
    this.pushUsage()
  }

  private pushUsage(): void {
    this.push({
      id: createId('evt'),
      at: nowIso(),
      kind: 'state',
      title: 'Token 用量',
      status: 'done',
      raw: { usage: true, stats: { ...this.usage } }
    })
  }

  /** 统计本次运行的工具调用 / 编辑 / 错误，用于结束时的总结 */
  private countEvent(event: AgentTimelineEvent): void {
    if (event.kind === 'tool') {
      this.runToolCalls += 1
      if (/(create|update|move|resize|rotate|delete|apply_layout)/i.test(event.title)) {
        this.runEdits += 1
      }
    } else if (event.kind === 'error') {
      this.runErrors += 1
    }
  }

  /** 把累积的推理 / 输出文本发成一条可折叠事件 */
  private flushFold(kind: 'reasoning' | 'output'): AgentTimelineEvent[] {
    const reasoning = kind === 'reasoning'
    const text = (reasoning ? this.reasoningText : this.outputText).trim()
    if (reasoning) this.reasoningText = ''
    else this.outputText = ''
    if (text.length === 0) return []
    return [
      {
        id: createId('evt'),
        at: nowIso(),
        kind: 'model',
        title: reasoning ? '模型思考过程' : '模型输出',
        detail: text,
        status: 'done',
        raw: { fold: true, foldKind: kind, kind, text }
      }
    ]
  }

  private flushAllFolds(): void {
    for (const event of [...this.flushFold('reasoning'), ...this.flushFold('output')]) {
      this.push(event)
    }
    for (const key of [...this.delegated.keys()]) {
      for (const event of [
        ...this.flushDelegated(key, 'reasoning'),
        ...this.flushDelegated(key, 'output')
      ]) {
        this.push(event)
      }
    }
  }

  get isRunning(): boolean {
    return this.running
  }

  /** 是否使用本地持久化状态库 */
  get isPersistent(): boolean {
    return this.storage !== null
  }

  /** 启动一次运行；返回 Mastra 的 runId */
  async start(goal: string, options: MastraRunOptions): Promise<{ runId: string }> {
    if (this.running) {
      throw new Error('Agent 正在运行（可能正在等待人工确认），请先处理待确认项或点击停止')
    }

    const runtime = await this.prepare(options)
    const mode = options.mode ?? 'agent'
    this.running = true
    this.stopReason = null
    this.abort = new AbortController()
    this.emit({ kind: 'state', title: 'Agent 状态：planning' })
    this.setState('planning')

    if (mode === 'workflow') {
      const run = await runtime.workflow.createRun()
      this.workflowRun = run
      this.trackRun(run.runId ?? '', goal, 'workflow')
      const stream = run.stream({ inputData: { goal } }) as StreamLike
      void this.consumeWorkflow(run, stream)
        .then((status) => this.finish(status))
        .catch((error: unknown) => this.failRun(error))
      return { runId: run.runId ?? '' }
    }

    const stream = (await runtime.agent.stream(goal, {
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
    this.trackRun(stream.runId ?? '', goal, 'agent')
    void this.consumeAgent(stream, stream.runId ?? '')
      .then((status) => this.finish(status))
      .catch((error: unknown) => this.failRun(error))
    return { runId: stream.runId ?? '' }
  }

  /**
   * 重启后恢复：把存储里仍挂起的运行与待审批项重新挂回时间线。
   *
   * - 工作流挂起在 review → 审批后用 runId 重新打开并 resume；
   * - Agent 等待工具审批 → 审批后 approveToolCall / declineToolCall；
   * - 工具内部审批（ctx.requestApproval）随进程中断，原运行无法续跑 → 审批后重新开始一轮；
   * - 上次仍在 running 的运行无法续跑，标记为中断并提示用户重新运行。
   */
  async restore(options: MastraRunOptions): Promise<RestoreSummary> {
    const summary: RestoreSummary = {
      interrupted: 0,
      approvals: 0,
      persistent: this.storage !== null
    }
    // 本进程正在跑（或正在恢复）时不恢复：同一次运行被两处 resume 会把状态库写坏
    if (this.running || this.restoring || this.resuming) {
      this.emit({
        kind: 'state',
        title: 'Agent 正在运行，本次不恢复挂起状态',
        detail: '运行结束后可再次点击面板恢复。',
        status: 'skipped'
      })
      return summary
    }

    this.restoring = true
    try {
      const runtime = await this.prepare(options)
      summary.persistent = this.storage !== null
      if (!this.isPersistent) return summary

      for (const run of this.journal?.markInterruptedRuns() ?? []) {
        summary.interrupted += 1
        this.emit({
          kind: 'state',
          title: `上次运行被中断：${run.goal.slice(0, 40)}`,
          detail: '应用退出时该运行仍在执行，无法续跑；请重新运行，Agent 会重读当前项目状态。',
          status: 'skipped'
        })
      }

      const { runs } = await runtime.workflow.listWorkflowRuns({
        workflowName: 'publication-workflow'
      })
      for (const entry of runs) {
        if (!isRecord(entry)) continue
        const runId = typeof entry['runId'] === 'string' ? entry['runId'] : ''
        const snapshot = entry['snapshot']
        if (runId.length === 0 || snapshotStatus(snapshot) !== 'suspended') continue
        if (this.ownsRun(runId)) continue
        const id = `review:${runId}`
        const detail = suspendedSummary(snapshot)
        this.registerRestored({ id, kind: 'review', runId, toolName: '人工审阅' }, detail)
        summary.approvals += 1
      }

      const suspended = await runtime.agent.listSuspendedRuns()
      for (const run of suspended.runs) {
        if (this.ownsRun(run.runId)) continue
        for (const call of run.toolCalls) {
          if (!call.requiresApproval) continue
          const id = `tool:${run.runId}:${call.toolCallId ?? ''}`
          this.registerRestored(
            {
              id,
              kind: 'tool',
              runId: run.runId,
              toolCallId: call.toolCallId,
              toolName: call.toolName ?? '工具'
            },
            compact(call.args, 300)
          )
          summary.approvals += 1
        }
      }

      for (const approval of this.journal?.pendingApprovals() ?? []) {
        if (approval.kind !== 'context' || this.restored.has(approval.id)) continue
        if (this.ownsRun(approval.runId)) continue
        this.registerRestored(
          {
            id: approval.id,
            kind: 'context',
            runId: approval.runId,
            toolName: approval.toolName
          },
          approval.detail
        )
        summary.approvals += 1
      }

      if (summary.approvals > 0) {
        this.emit({
          kind: 'state',
          title: `已恢复 ${summary.approvals} 项待人工确认`,
          detail: '上次运行在等待确认时退出，可在时间线里继续处理。',
          status: 'pending'
        })
      }
      return summary
    } finally {
      this.restoring = false
    }
  }

  /** 这个运行是否由本进程持有（正在跑或正在等人工确认）：恢复时必须跳过 */
  private ownsRun(runId: string): boolean {
    if (runId.length === 0) return false
    if (this.running && runId === this.currentRunId) return true
    for (const pending of this.pending.values()) {
      if (pending.runId === runId) return true
    }
    return false
  }

  /** 暂停 / 停止：中止当前流；已挂起的审批一并拒绝 */
  stop(reason: 'paused' | 'cancelled' = 'cancelled'): void {
    this.running = false
    this.stopReason = reason
    this.abort?.abort(new Error(reason))
    const cancel = this.workflowRun?.cancel
    if (cancel) void Promise.resolve(cancel.call(this.workflowRun)).catch(() => undefined)
    this.workflowRun = null
    for (const pending of this.pending.values()) pending.resolve({ approved: false, reason })
    this.pending.clear()
    this.journal?.updateRun(this.currentRunId, reason)
    // 等待审批时直接 return 的分支也必须上报状态，否则界面会一直停在「运行中」
    this.setState(reason === 'paused' ? 'paused' : 'cancelled')
  }

  /** 人工决定：工具调用审批、工具内部审批、工作流审阅（含重启后恢复的）都用这一个入口 */
  approve(requestId: string, approved: boolean, reason?: string): void {
    const pending = this.pending.get(requestId)
    if (pending) {
      this.pending.delete(requestId)
      this.journal?.resolveApproval(requestId, approved, reason)
      pending.resolve({ approved, reason })
      this.emitDecision(pending.toolName, requestId, approved, reason)
      return
    }

    const restored = this.restored.get(requestId)
    if (!restored) return
    this.restored.delete(requestId)
    this.journal?.resolveApproval(requestId, approved, reason)
    this.emitDecision(restored.toolName, requestId, approved, reason)
    // 同一次运行只允许一处 resume：重复 resume 会让状态库出现互相覆盖的快照
    if (this.running || this.resuming || this.ownsRun(restored.runId)) {
      this.emit({
        kind: 'error',
        title: '该运行正在处理中',
        detail: '已记录你的决定，但当前运行仍在进行，不再重复恢复。',
        status: 'skipped'
      })
      return
    }
    void this.resumeRestored(restored, approved, reason).catch((error: unknown) => {
      console.error('[agent] 恢复运行失败', error)
    })
  }

  /**
   * 退出前释放数据库句柄。
   *
   * 刻意不调用 stop()：挂起的运行与待审批项必须原样留在存储里，下次启动才能恢复。
   */
  async dispose(): Promise<void> {
    this.pending.clear()
    this.restored.clear()
    await this.storage?.close()
    this.storage = null
    this.journal = null
    this.runtime = null
    this.agent = null
  }

  // ------------------------------------------------------------------ 内部

  private emit(event: Omit<AgentTimelineEvent, 'id' | 'at'>): void {
    this.push({ id: createId('evt'), at: nowIso(), ...event })
  }

  private emitDecision(
    toolName: string,
    requestId: string,
    approved: boolean,
    reason?: string
  ): void {
    this.emit({
      kind: 'approval',
      title: `${toolName}：${approved ? '人工已批准' : '人工已拒绝'}`,
      detail: reason,
      status: approved ? 'done' : 'failed',
      raw: { id: requestId, approved }
    })
  }

  /** 构建 Mastra 实例：工具、角色 Agent、工作流与存储（存储与日志跨运行复用） */
  private async prepare(options: MastraRunOptions): Promise<Runtime> {
    const skills = options.skills ?? []
    const layout = resolveLayoutHint(skills)
    const mode = options.mode ?? 'agent'
    const tools = createMastraTools(this.deps.tools ?? AGENT_TOOLS, {
      getContext: () => this.wrapContext(layout),
      emit: (event) => this.push(event),
      approvalPolicy: mode === 'workflow' ? 'context' : 'mastra'
    })
    const model = createDeepSeekModel({
      apiKey: options.apiKey,
      model: options.model,
      baseUrl: options.baseUrl
    })
    const roles = createRoleAgents({ model, tools, skills })
    // 工作流始终注册：重启后即便当前设置是 agent 模式，也能恢复挂起在 review 的运行
    const workflow = createPublicationWorkflow({
      editor: roles.editor,
      editorial: roles.editorial,
      design: roles.design,
      emit: (event) => this.push(event),
      maxSteps: options.maxSteps
    })

    const storage = await this.resolveStorage()
    // 审批与挂起依赖快照：workflow 必须注册到 Mastra 实例才能拿到 storage
    const mastra = new Mastra({
      agents: {
        'editor-agent': roles.editor,
        'editorial-agent': roles.editorial,
        'design-agent': roles.design
      },
      workflows: { 'publication-workflow': workflow } as never,
      storage: (storage?.storage ?? new InMemoryStore()) as never
    })

    this.agent = mastra.getAgentById('editor-agent') as Agent
    const registered = mastra.getWorkflow('publication-workflow') as unknown as WorkflowHandle
    this.runtime = { mastra, agent: this.agent, workflow: registered, options }
    return this.runtime
  }

  /** 打开本地状态库；失败时退回内存存储并明确告知，绝不静默 */
  private async resolveStorage(): Promise<AgentStorageHandle | null> {
    const dir = this.deps.stateDir
    if (dir === undefined) return null
    if (this.storage !== null) return this.storage

    try {
      this.journal = AgentJournal.open(dir)
    } catch (error) {
      if (!(error instanceof JournalVersionError)) throw error
      // 日志来自更新的应用版本：不覆盖用户数据，本次退回内存存储
      this.emit({
        kind: 'error',
        title: 'Agent 本地状态不可用',
        detail: `${error.message}；本次运行不持久化，请升级应用后再试。`,
        status: 'failed'
      })
      return null
    }

    try {
      this.storage = await openAgentStorage({ dir })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.journal = null
      this.emit({
        kind: 'error',
        title: 'Agent 状态库打开失败',
        detail: `${message}；本次运行不持久化。`,
        status: 'failed'
      })
      return null
    }

    for (const file of this.storage.quarantined) {
      this.emit({
        kind: 'error',
        title: 'Agent 状态库已隔离重建',
        detail: `旧文件损坏，已改名为 ${file}`,
        status: 'failed'
      })
    }
    for (const file of this.journal.quarantined) {
      this.emit({
        kind: 'error',
        title: 'Agent 运行日志已隔离重建',
        detail: `旧文件损坏，已改名为 ${file}`,
        status: 'failed'
      })
    }
    return this.storage
  }

  private trackRun(runId: string, goal: string, mode: 'agent' | 'workflow'): void {
    this.currentRunId = runId
    this.runToolCalls = 0
    this.runEdits = 0
    this.runErrors = 0
    this.usage = emptyUsage()
    this.delegated.clear()
    this.pushUsage()
    if (runId.length === 0) return
    this.journal?.recordRun({ runId, mode, goal, status: 'running' })
  }

  private finish(status: JournalRunStatus): void {
    this.running = false
    this.abort = null
    this.workflowRun = null
    this.flushAllFolds()
    if (this.currentRunId.length > 0) this.journal?.updateRun(this.currentRunId, status)
    this.setState(status === 'interrupted' ? 'failed' : status)
    this.emitSummary(status)
  }

  /** 结束时生成中文总结，替代冷冰冰的完成状态 */
  private emitSummary(status: JournalRunStatus): void {
    const stats = {
      toolCalls: this.runToolCalls,
      edits: this.runEdits,
      errors: this.runErrors,
      usage: { ...this.usage }
    }
    let detail: string
    if (status === 'completed') {
      detail =
        this.runToolCalls === 0
          ? '本次运行没有执行工具调用，可以直接告诉我下一步要调整什么。'
          : `本次共执行 ${this.runToolCalls} 次工具调用，其中 ${this.runEdits} 次为版面编辑。`
      detail +=
        this.runErrors > 0
          ? `过程中出现 ${this.runErrors} 次错误，可展开详情查看。`
          : '未出现错误。'
      detail += '可继续告诉我需要微调的地方。'
    } else if (status === 'paused') {
      detail = `已暂停。已完成 ${this.runEdits} 处编辑，随时可以继续。`
    } else if (status === 'cancelled') {
      detail = `已停止。本次已完成 ${this.runEdits} 处编辑。`
    } else {
      detail = `运行失败。本次已完成 ${this.runEdits} 处编辑，请查看上方错误详情。`
    }

    this.push({
      id: createId('evt'),
      at: nowIso(),
      kind: 'state',
      title:
        status === 'completed'
          ? '完成'
          : status === 'paused'
            ? '已暂停'
            : status === 'cancelled'
              ? '已停止'
              : '运行失败',
      detail,
      status: status === 'failed' ? 'failed' : 'done',
      raw: { summary: true, status, stats }
    })
  }

  /** 兜底：消费流的 Promise 链上任何异常都不能变成 unhandledRejection（会带走主进程） */
  private failRun(error: unknown): void {
    console.error('[agent] 运行异常结束', error)
    this.reportFailure(error)
    this.finish('failed')
  }

  private registerRestored(approval: RestoredApproval, detail?: string): void {
    this.restored.set(approval.id, approval)
    this.journal?.recordApproval({
      id: approval.id,
      kind: approval.kind,
      runId: approval.runId,
      toolCallId: approval.toolCallId,
      toolName: approval.toolName,
      detail
    })
    this.emit({
      kind: 'approval',
      title: `需要确认：${approval.toolName}`,
      detail,
      status: 'pending',
      raw: {
        id: approval.id,
        pending: true,
        kind: approval.kind,
        toolName: approval.toolName,
        runId: approval.runId,
        toolCallId: approval.toolCallId,
        restored: true
      }
    })
  }

  private async resumeRestored(
    approval: RestoredApproval,
    approved: boolean,
    reason?: string
  ): Promise<void> {
    const runtime = this.runtime
    if (runtime === null) {
      this.emit({
        kind: 'error',
        title: '无法恢复运行',
        detail: 'Agent 尚未初始化，请重新运行。',
        status: 'failed'
      })
      return
    }

    this.resuming = true
    this.running = true
    this.stopReason = null
    this.abort = new AbortController()
    this.currentRunId = approval.runId
    this.setState('resuming')
    try {
      if (approval.kind === 'review') {
        const run = await runtime.workflow.createRun({ runId: approval.runId })
        this.workflowRun = run
        const stream = run.resumeStream({
          step: 'review',
          resumeData: { approved, note: reason }
        }) as StreamLike
        this.finish(await this.consumeWorkflow(run, stream))
        return
      }

      if (approval.kind === 'tool') {
        const stream = approved
          ? await runtime.agent.approveToolCall({
              runId: approval.runId,
              toolCallId: approval.toolCallId
            })
          : await runtime.agent.declineToolCall({
              runId: approval.runId,
              toolCallId: approval.toolCallId,
              reason: reason ?? '人工拒绝'
            })
        this.finish(await this.consumeAgent(stream as unknown as StreamLike, approval.runId))
        return
      }

      // 工具内部审批：原运行已随进程退出，续跑不可行 → 重新开始并让 Agent 重读项目状态
      this.running = false
      this.abort = null
      await this.start(CONTINUE_GOAL, runtime.options)
    } catch (error) {
      this.reportFailure(error)
      this.finish('failed')
    } finally {
      this.resuming = false
    }
  }

  /** 注入版式提示，并把工具内部的 requestApproval 变成真实挂起 */
  private wrapContext(layout: ReturnType<typeof resolveLayoutHint>): ToolContext {
    const base = this.deps.getContext()
    return {
      ...base,
      layout,
      emit: (event) => this.emit(event),
      requestApproval: async (request) => {
        const requestId = createId('appr')
        const decision = await this.waitForApproval(requestId, {
          kind: 'context',
          toolName: request.title,
          detail: request.message
        })
        return decision.approved
      }
    }
  }

  private async consumeAgent(stream: StreamLike, runId: string): Promise<JournalRunStatus> {
    this.emit({ kind: 'state', title: 'Agent 状态：running' })
    this.setState('running')
    let current = stream

    try {
      while (true) {
        let approval: { toolCallId: string; toolName: string; args?: unknown } | null = null
        for await (const chunk of current.fullStream) {
          const type = (chunk as { type?: string }).type
          const payload = (chunk as { payload?: Record<string, unknown> }).payload
          const isApproval = type === 'tool-call-approval' && payload?.['toolCallId'] !== undefined
          // 审批事件由 waitForApproval 统一发出（带 pending 标记），这里不再重复进时间线
          if (!isApproval) {
            for (const event of this.collect(chunk)) this.push(event)
          }
          if (isApproval) {
            approval = {
              toolCallId: String(payload?.['toolCallId']),
              toolName: String(payload?.['toolName'] ?? '工具'),
              args: payload?.['args']
            }
            break
          }
        }
        if (!approval || !this.agent) {
          this.flushAllFolds()
          break
        }

        this.emit({ kind: 'state', title: `Agent 状态：waiting_human（${approval.toolName}）` })
        this.setState('waiting_human', approval.toolName)
        const decision = await this.waitForApproval(approval.toolCallId, {
          kind: 'tool',
          toolName: approval.toolName,
          toolCallId: approval.toolCallId,
          detail: compact(approval.args, 300)
        })
        // 等待期间被暂停 / 停止：不再续跑，直接收尾
        if (!this.running) return this.stopReason ?? 'cancelled'
        this.emit({ kind: 'state', title: 'Agent 状态：running' })
        this.setState('running')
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
      this.setState('completed', '汇总输出')
      return 'completed'
    } catch (error) {
      return this.reportFailure(error)
    }
  }

  private async consumeWorkflow(
    run: WorkflowRunHandle,
    stream: StreamLike
  ): Promise<JournalRunStatus> {
    this.emit({ kind: 'state', title: 'Agent 状态：running' })
    this.setState('running')
    let current: StreamLike | null = stream

    try {
      while (current !== null) {
        let summary = ''
        for await (const chunk of current.fullStream) {
          for (const event of this.collect(chunk)) this.push(event)
          const payload = (chunk as { payload?: Record<string, unknown> }).payload
          const suspendPayload = payload?.['suspendPayload'] as { summary?: string } | undefined
          if (typeof suspendPayload?.summary === 'string') summary = suspendPayload.summary
        }
        this.flushAllFolds()
        const result = current.result === undefined ? undefined : await current.result
        if (result?.status !== 'suspended') break

        this.emit({ kind: 'state', title: 'Agent 状态：waiting_human（人工审阅）' })
        this.setState('waiting_human', '人工审阅')
        const requestId = `review:${run.runId ?? this.currentRunId}`
        const decision = await this.waitForApproval(requestId, {
          kind: 'review',
          toolName: '人工审阅',
          detail: summary.length > 0 ? summary : undefined
        })
        // 等待期间被暂停 / 停止：run 已取消，不再 resume
        if (!this.running) return this.stopReason ?? 'cancelled'
        this.emit({ kind: 'state', title: 'Agent 状态：running' })
        this.setState('running')
        const next = run.resumeStream({
          step: 'review',
          resumeData: { approved: decision.approved, note: decision.reason }
        })
        current = isStreamLike(next) ? (next as StreamLike) : null
        if (current === null) {
          await Promise.resolve(next)
          break
        }
      }
      this.emit({ kind: 'state', title: 'Agent 状态：completed' })
      this.setState('completed', '汇总输出')
      return 'completed'
    } catch (error) {
      return this.reportFailure(error)
    }
  }

  private reportFailure(error: unknown): JournalRunStatus {
    const message = error instanceof Error ? error.message : String(error)
    const aborted = message === 'paused' || message === 'cancelled'
    this.emit({
      kind: aborted ? 'state' : 'error',
      title: aborted ? `Agent 状态：${message}` : 'Agent 运行失败',
      detail: aborted ? undefined : message,
      status: aborted ? 'skipped' : 'failed'
    })
    if (message === 'paused') return 'paused'
    if (message === 'cancelled') return 'cancelled'
    return 'failed'
  }

  private waitForApproval(
    requestId: string,
    meta: {
      kind: JournalApprovalKind
      toolName: string
      toolCallId?: string
      detail?: string
    }
  ): Promise<{ approved: boolean; reason?: string }> {
    this.journal?.recordApproval({
      id: requestId,
      kind: meta.kind,
      runId: this.currentRunId,
      toolCallId: meta.toolCallId,
      toolName: meta.toolName,
      detail: meta.detail
    })
    this.journal?.updateRun(this.currentRunId, 'waiting_human')
    // 统一发一条带 pending 标记的审批事件：渲染层据此渲染「允许 / 拒绝」，
    // 不再依赖 Mastra chunk 的 payload 形状
    this.emit({
      kind: 'approval',
      title: `需要确认：${meta.toolName}`,
      detail: meta.detail,
      status: 'pending',
      raw: {
        id: requestId,
        pending: true,
        kind: meta.kind,
        toolName: meta.toolName,
        runId: this.currentRunId,
        toolCallId: meta.toolCallId
      }
    })
    return new Promise((resolve) => {
      this.pending.set(requestId, { toolName: meta.toolName, runId: this.currentRunId, resolve })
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
