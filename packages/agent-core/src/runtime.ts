import type {
  AgentToolDefinition,
  LayoutHint,
  ToolContext,
  ToolEvent
} from '@pressroom/agent-tools'
import { resolveLayoutHint, renderSkillPrompt } from './skills'
import type { AgentSkill } from './skills'
import type {
  GenerateStructuredOptions,
  ModelProvider,
  ModelResult,
  TextMessage
} from '@pressroom/model-provider'
import type { AgentStatus, PublicationProject } from '@pressroom/publication-schema'
import { createId, nowIso } from '@pressroom/shared'
import { z } from 'zod'
import type { AgentRun, AgentStepRecord, ModelCallRecord, ToolCallRecord } from './run'
import { assertTransition, canTransition, isHumanControlled } from './state-machine'

/**
 * Agent Runtime：规划 → 工具执行 → 观测 的确定性循环。
 *
 * - 只通过工具里的 ctx.commit 修改项目，自身从不直接改写 project；
 * - 每一轮都重新读取 ctx.getProject()，人工编辑属于合法状态变更；
 * - 工具报错按「重试 → 换工具（交回模型）→ 人工介入」处理，绝不吞掉；
 * - 所有状态迁移都经过 assertTransition。
 */

export interface AgentTimelineEvent extends ToolEvent {
  id: string
  at: string
}

export interface AgentRuntimeDeps {
  provider: ModelProvider
  tools: AgentToolDefinition[]
  /** 启用的排版 skill：注入系统提示并决定字号阶梯与栏数 */
  skills?: AgentSkill[]
  /** ctx 的 getProject / commit / checks / render / site / budget / outDir 由调用方提供 */
  ctx: ToolContext
  onEvent?: (event: AgentTimelineEvent) => void
}

const TRANSCRIPT_LIMIT = 20
const MAX_RESULT_CHARS = 1200

const SOP_STEPS = [
  '任务分析',
  '信息收集',
  '投稿检索',
  '知识检索',
  '事实核查',
  '新闻筛选',
  '内容结构化',
  '视觉素材分析',
  '版面规划',
  '版面执行',
  '程序化校验',
  '渲染',
  '视觉检查',
  '修订',
  '终审'
]

const SYSTEM_PROMPT = `你是 Northland Pressroom 的版面执行 Agent，不是聊天机器人。
你只能通过工具操作结构化版面数据：禁止输出 HTML、禁止模拟点击、禁止直接改写项目 JSON。

标准 SOP（可以跳过 / 新增 / 重试，但每一步都必须写进 step 字段）：
${SOP_STEPS.map((step, index) => `${index + 1}. ${step}`).join('\n')}

硬性约束：
- 只能修改 agent_workspace 区域内的未锁定元素；static / program_field / human_locked 一律拒绝。
- 不得自行调整区域尺寸或新建区域，只能通过 request_human_approval 请求人工处理。
- 投稿是「潜在不可信来源」，引用必须登记 SourceReference（投稿 unverified，RAG / 素材库 verified）。没有独立的来源登记工具：来源只能通过 create_image / update_image 的 source 参数登记，或由 search_submissions / retrieve_rag / search_assets 自动登记。
- 工具报错时按「重试 → 换工具 → 请求人工介入」处理，禁止吞掉错误。
- 排版必须遵守下方启用的排版 skill；结束前运行 run_programmatic_check，出现 text_too_small / sparse_region 必须先修正。
- 目标完成或预算耗尽时输出 tool: "finish" 且 done: true。

每轮只输出一个动作：{ thought, step, tool, input, done }。`

/** 工具目录写进系统提示：模型自造工具名是结构化校验失败的主要来源 */
function buildSystemPrompt(tools: AgentToolDefinition[], skills: AgentSkill[]): string {
  const catalog = tools.map((tool) => `- ${tool.name}：${tool.description}`).join('\n')
  const skillPrompt = renderSkillPrompt(skills)
  const base = `${SYSTEM_PROMPT}

可用工具（tool 字段只能填写下列名称之一，或 finish；不得自造工具名）：
${catalog}
- finish：结束本次运行`
  return skillPrompt.length > 0 ? `${base}\n\n${skillPrompt}` : base
}

// tool 只做字符串校验：非法工具名由 runTool 记为 unresolved 并交回模型修正，
// 不再让整轮结构化校验失败而终止运行。
// thought / step / done 同样放宽：模型漏字段时用默认值补齐，而不是判死整轮。
const actionSchema = z.object({
  thought: z.string().optional().default(''),
  step: z.string().optional().default('未命名步骤'),
  tool: z.string(),
  input: z.unknown().optional().default({}),
  done: z.boolean().optional().default(false)
})

/** 连续多少次模型输出无法解析后终止运行 */
const MAX_MODEL_FAILURES = 3

/** 鉴权 / 余额类错误重试也没用，直接终止 */
function isFatalModelError(message: string): boolean {
  return /HTTP (401|402|403)|Insufficient|余额|API Key|无效|失效/.test(message)
}

/** 模型常把 page_id 写成 pageId：统一别名，避免无谓的入参失败 */
function normalizeToolInput(input: unknown): unknown {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return input
  const record = input as Record<string, unknown>
  if (record['page_id'] === undefined && typeof record['pageId'] === 'string') {
    return { ...record, page_id: record['pageId'] }
  }
  return input
}

export type AgentAction = z.infer<typeof actionSchema>

interface PendingApproval {
  title: string
  resolve: (approved: boolean) => void
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function compact(value: unknown, max = MAX_RESULT_CHARS): string {
  let text: string
  try {
    text = JSON.stringify(value) ?? String(value)
  } catch {
    text = String(value)
  }
  return text.length <= max ? text : `${text.slice(0, max)}…（已截断）`
}

function summarizeProject(project: PublicationProject): string {
  const pages = project.pages.map((page) => {
    const regions = page.regions.map(
      (region) =>
        `${region.id}|${region.type}|${region.name}|${region.x},${region.y},${region.width}x${region.height}${
          region.locked ? '|locked' : ''
        }`
    )
    const elements = page.elements.map(
      (element) =>
        `${element.id}|${element.type}|${element.x},${element.y},${element.width}x${element.height}|region=${
          element.regionId ?? '-'
        }|${element.content.slice(0, 40)}`
    )
    return [
      `页面 ${page.id}「${page.name}」画布 ${page.canvas.width}x${page.canvas.height}${page.canvas.unit}`,
      `区域（${regions.length}）：${regions.join(' ; ') || '无'}`,
      `元素（${elements.length}）：${elements.join(' ; ') || '无'}`
    ].join('\n')
  })
  return [
    `项目 ${project.id}「${project.title}」共 ${project.pages.length} 页`,
    ...pages,
    `素材 ${project.assets.length} 个，来源引用 ${project.sourceRefs.length} 条，更新时间 ${project.updatedAt}`
  ].join('\n')
}

export class AgentRuntime {
  private readonly deps: AgentRuntimeDeps
  private readonly toolsByName: Map<string, AgentToolDefinition>
  private readonly systemPrompt: string
  private readonly layoutHint: LayoutHint
  private statusValue: AgentStatus = 'idle'
  private currentRun: AgentRun | null = null
  private active = false
  private pauseRequested = false
  private stopRequested = false
  private abort: AbortController | null = null
  private readonly pendingApprovals = new Map<string, PendingApproval>()
  private transcript: TextMessage[] = []
  private goal = ''
  private stepsUsed = 0
  private visionLoops = 0
  private visionCalls = 0
  private tokens = 0
  private changeLabels: string[] = []
  private seenHistoryIds = new Set<string>()
  private modelFailures = 0

  constructor(deps: AgentRuntimeDeps) {
    this.deps = deps
    this.toolsByName = new Map(deps.tools.map((tool) => [tool.name, tool] as const))
    const skills = deps.skills ?? []
    this.systemPrompt = buildSystemPrompt(deps.tools, skills)
    this.layoutHint = resolveLayoutHint(skills)
  }

  get status(): AgentStatus {
    return this.statusValue
  }

  get run(): AgentRun | null {
    return this.currentRun
  }

  async start(goal: string): Promise<AgentRun> {
    if (this.active) throw new Error('Agent 已在运行')
    if (this.statusValue !== 'idle') this.transition('idle')
    this.transition('planning')

    const project = this.deps.ctx.getProject()
    this.goal = goal
    this.currentRun = {
      runId: createId('run'),
      projectId: project.id,
      startedAt: nowIso(),
      status: this.statusValue,
      steps: [],
      toolCalls: [],
      modelCalls: [],
      humanInterventions: [],
      errors: []
    }
    this.resetRunState(project)
    this.active = true
    this.transition('running')
    return this.loop()
  }

  pause(): void {
    this.pauseRequested = true
    if (this.active) return
    this.transition('paused')
  }

  async resume(): Promise<AgentRun> {
    if (this.active) throw new Error('Agent 已在运行')
    this.active = true
    this.transition('resuming')
    // 恢复时必须重读项目状态：暂停期间的人工编辑是合法状态变更
    const project = this.deps.ctx.getProject()
    const elements = project.pages.reduce((total, page) => total + page.elements.length, 0)
    const regions = project.pages.reduce((total, page) => total + page.regions.length, 0)
    this.emit({
      kind: 'state',
      title: '恢复运行',
      detail: `已重新读取项目状态：${project.pages.length} 页 / ${elements} 个元素 / ${regions} 个区域`,
      status: 'done'
    })
    this.pauseRequested = false
    this.transition('running')
    return this.loop()
  }

  stop(): void {
    this.stopRequested = true
    this.abort?.abort()
    for (const pending of this.pendingApprovals.values()) pending.resolve(false)
    this.pendingApprovals.clear()
    if (this.active) return
    this.transition('cancelled')
  }

  approve(requestId: string, approved: boolean): void {
    const pending = this.pendingApprovals.get(requestId)
    if (!pending) return
    this.pendingApprovals.delete(requestId)
    pending.resolve(approved)
  }

  // ------------------------------------------------------------------ loop

  private async loop(): Promise<AgentRun> {
    const run = this.currentRun
    if (!run) throw new Error('没有进行中的运行')

    while (true) {
      if (this.stopRequested) return this.cancel()
      if (this.pauseRequested) return this.pauseNow()
      const note = this.budgetNote()
      if (note) return this.finish(note)

      let action: AgentAction
      try {
        action = await this.nextAction()
        this.modelFailures = 0
      } catch (error) {
        const message = messageOf(error)
        // 鉴权 / 余额错误或连续失败过多才终止；否则把错误回灌给模型继续下一轮
        if (isFatalModelError(message) || this.modelFailures >= MAX_MODEL_FAILURES) {
          return this.fail(error)
        }
        this.modelFailures += 1
        this.emit({
          kind: 'error',
          title: `模型输出无法解析，重试（${this.modelFailures}/${MAX_MODEL_FAILURES}）`,
          detail: message,
          status: 'failed'
        })
        this.pushTranscript({
          role: 'user',
          content: `上一轮输出无法解析：${message}。请只输出一个 JSON 对象：{ thought, step, tool, input, done }`
        })
        continue
      }
      this.stepsUsed += 1
      this.markStep(action.step)
      // 暂停 / 停止后不得再发起新的 Tool Call
      if (this.stopRequested || this.pauseRequested) continue

      const toolName = action.tool
      if (action.done || toolName === 'finish') return this.finish()
      await this.runTool(toolName, action.input)
    }
  }

  private async nextAction(): Promise<AgentAction> {
    const project = this.deps.ctx.getProject()
    const messages: TextMessage[] = [
      { role: 'system', content: this.systemPrompt },
      {
        role: 'user',
        content: `目标：${this.goal}\n\n当前项目状态（每轮重新读取）：\n${summarizeProject(project)}`
      },
      ...this.transcript.slice(-TRANSCRIPT_LIMIT)
    ]
    const started = Date.now()
    const record: ModelCallRecord = {
      id: createId('model'),
      model: this.deps.provider.textModel,
      purpose: 'structured'
    }
    try {
      const result = await this.deps.provider.generateStructured({
        messages,
        schema: actionSchema,
        temperature: 0,
        signal: this.abort?.signal
      })
      record.promptTokens = result.usage.promptTokens
      record.completionTokens = result.usage.completionTokens
      record.durationMs = Date.now() - started
      this.tokens += (result.usage.promptTokens ?? 0) + (result.usage.completionTokens ?? 0)
      this.currentRun?.modelCalls.push(record)
      // 带 default 的 schema 输入类型比输出类型宽松，这里按输出类型使用
      const action = result.value as AgentAction
      this.pushTranscript({
        role: 'assistant',
        content: compact({ step: action.step, tool: action.tool, input: action.input })
      })
      return action
    } catch (error) {
      record.error = messageOf(error)
      record.durationMs = Date.now() - started
      this.currentRun?.modelCalls.push(record)
      throw error
    }
  }

  private async runTool(name: string, input: unknown): Promise<void> {
    const run = this.currentRun
    if (!run) return
    const started = Date.now()
    const record: ToolCallRecord = {
      id: createId('call'),
      tool: name,
      input,
      startedAt: nowIso(),
      retryCount: 0
    }
    this.emit({
      kind: 'tool',
      title: `调用 ${name}`,
      detail: compact(input, 300),
      status: 'running'
    })

    const tool = this.toolsByName.get(name)
    if (!tool) {
      // 模型自造工具名：记为 unresolved 并把合法清单回灌给模型，不终止运行
      const available = [...this.toolsByName.keys(), 'finish'].join(' / ')
      this.recordToolFailure(
        record,
        run,
        `未知工具：${name}。tool 只能填写：${available}`,
        'unresolved',
        `工具不可用：${name}`
      )
    } else {
      const parsed = tool.input.safeParse(normalizeToolInput(input))
      if (!parsed.success) {
        // 入参不合法是确定性错误：不重试，直接交回模型修正
        const reason = `入参不合法：${parsed.error.issues
          .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
          .join('; ')}`
        this.recordToolFailure(record, run, reason, 'unresolved', `工具入参不合法：${name}`)
      } else {
        await this.executeWithRetry(tool, parsed.data, record, run)
      }
    }

    record.durationMs = Date.now() - started
    run.toolCalls.push(record)
    this.emit({
      kind: 'tool',
      title: `${name} ${record.error ? '失败' : '完成'}`,
      detail: compact(record.error ?? record.result),
      status: record.error ? 'failed' : 'done',
      raw: record
    })
    this.pushTranscript({
      role: 'user',
      content: compact({ tool: name, result: record.result, error: record.error })
    })
    this.collectChanges()
    if (name === 'run_visual_check' && !record.error) this.visionLoops += 1
  }

  private async executeWithRetry(
    tool: AgentToolDefinition,
    input: unknown,
    record: ToolCallRecord,
    run: AgentRun
  ): Promise<void> {
    const retryLimit = this.deps.ctx.budget.retryLimit
    let attempt = 0
    while (true) {
      try {
        record.result = await tool.execute(input, this.buildToolContext())
        record.resolution = attempt > 0 ? 'retried' : undefined
        return
      } catch (error) {
        const message = messageOf(error)
        if (attempt >= retryLimit) {
          this.recordToolFailure(
            record,
            run,
            message,
            'human_intervention',
            `工具失败：${record.tool}`
          )
          run.humanInterventions.push({
            at: nowIso(),
            action: 'tool_error',
            note: `${record.tool}: ${message}`
          })
          return
        }
        attempt += 1
        record.retryCount = attempt
        this.emit({
          kind: 'tool',
          title: `重试 ${record.tool}（${attempt}/${retryLimit}）`,
          detail: message,
          status: 'pending'
        })
      }
    }
  }

  private recordToolFailure(
    record: ToolCallRecord,
    run: AgentRun,
    message: string,
    resolution: NonNullable<ToolCallRecord['resolution']>,
    title: string
  ): void {
    record.error = message
    record.resolution = resolution
    run.errors.push({ at: nowIso(), tool: record.tool, message, input: record.input })
    this.emit({ kind: 'error', title, detail: message, status: 'failed', raw: record.input })
  }

  // ------------------------------------------------------------- tool context

  private buildToolContext(): ToolContext {
    const base = this.deps.ctx
    return {
      getProject: () => base.getProject(),
      commit: (result) => base.commit(result),
      checks: base.checks,
      render: base.render,
      provider: this.wrapProvider(),
      site: base.site,
      requestApproval: (request) => this.requestApproval(request),
      emit: (event) => this.emit(event),
      budget: base.budget,
      shouldStop: () => this.shouldStop(),
      outDir: base.outDir,
      layout: this.layoutHint
    }
  }

  /** 包一层 provider：视觉调用计入 visionBudget 与 modelCalls */
  private wrapProvider(): ModelProvider {
    const base = this.deps.provider
    return {
      id: base.id,
      textModel: base.textModel,
      visionModel: base.visionModel,
      generateText(options) {
        return base.generateText(options)
      },
      generateStructured<T>(options: GenerateStructuredOptions<T>): Promise<ModelResult<T>> {
        return base.generateStructured(options)
      },
      vision: async (options) => {
        this.visionCalls += 1
        const started = Date.now()
        const record: ModelCallRecord = {
          id: createId('model'),
          model: base.visionModel,
          purpose: 'vision'
        }
        try {
          const result = await base.vision(options)
          record.promptTokens = result.usage.promptTokens
          record.completionTokens = result.usage.completionTokens
          record.durationMs = Date.now() - started
          this.tokens += (result.usage.promptTokens ?? 0) + (result.usage.completionTokens ?? 0)
          this.currentRun?.modelCalls.push(record)
          return result
        } catch (error) {
          record.error = messageOf(error)
          record.durationMs = Date.now() - started
          this.currentRun?.modelCalls.push(record)
          throw error
        }
      }
    }
  }

  private async requestApproval(request: { title: string; message: string }): Promise<boolean> {
    const id = createId('appr')
    if (canTransition(this.statusValue, 'waiting_human')) this.transition('waiting_human')
    this.emit({
      kind: 'approval',
      title: request.title,
      detail: request.message,
      status: 'pending',
      raw: { id, ...request }
    })
    this.currentRun?.humanInterventions.push({
      at: nowIso(),
      action: 'approval_requested',
      note: request.title
    })
    const approved = await new Promise<boolean>((resolve) => {
      this.pendingApprovals.set(id, { title: request.title, resolve })
    })
    this.currentRun?.humanInterventions.push({
      at: nowIso(),
      action: approved ? 'approved' : 'rejected',
      note: request.title
    })
    this.emit({
      kind: 'approval',
      title: request.title,
      detail: approved ? '人工已批准' : '人工已拒绝',
      status: approved ? 'done' : 'failed',
      raw: { id, approved }
    })
    // 等待期间状态可能已被 pause / stop 改变，这里只在合法时回到 running
    if (this.statusValue === 'waiting_human' && canTransition('waiting_human', 'running')) {
      this.transition('running')
    }
    return approved
  }

  private shouldStop(): boolean {
    return this.pauseRequested || this.stopRequested || isHumanControlled(this.statusValue)
  }

  // ------------------------------------------------------------- run endings

  private finish(note?: string): AgentRun {
    const run = this.currentRun
    if (!run) throw new Error('没有进行中的运行')
    const at = nowIso()
    for (const step of run.steps) {
      if (step.status === 'running') {
        step.status = 'done'
        step.completedAt = at
      }
    }
    if (note) {
      run.steps.push({
        id: createId('step'),
        title: note,
        status: 'skipped',
        startedAt: at,
        completedAt: at
      })
      this.emit({ kind: 'state', title: '预算耗尽', detail: note, status: 'skipped' })
    }
    this.collectChanges()
    run.finalChanges = [...this.changeLabels]
    run.completedAt = at
    this.transition('completed')
    this.active = false
    this.abort = null
    return run
  }

  private pauseNow(): AgentRun {
    const run = this.currentRun
    if (!run) throw new Error('没有进行中的运行')
    for (const step of run.steps) {
      if (step.status === 'running') step.status = 'pending'
    }
    this.transition('paused')
    this.active = false
    return run
  }

  private cancel(): AgentRun {
    const run = this.currentRun
    if (!run) throw new Error('没有进行中的运行')
    const at = nowIso()
    for (const step of run.steps) {
      if (step.status === 'running') {
        step.status = 'skipped'
        step.completedAt = at
      }
    }
    run.completedAt = at
    this.transition('cancelled')
    this.active = false
    this.abort = null
    return run
  }

  private fail(error: unknown): AgentRun {
    const run = this.currentRun
    if (!run) throw new Error('没有进行中的运行')
    const message = messageOf(error)
    const at = nowIso()
    run.errors.push({ at, message })
    for (const step of run.steps) {
      if (step.status === 'running') {
        step.status = 'failed'
        step.completedAt = at
      }
    }
    this.emit({ kind: 'error', title: '模型调用失败', detail: message, status: 'failed' })
    run.completedAt = at
    this.transition('failed')
    this.active = false
    this.abort = null
    return run
  }

  // ----------------------------------------------------------------- helpers

  private budgetNote(): string | null {
    const budget = this.deps.ctx.budget
    if (this.stepsUsed >= budget.maxSteps) return `预算耗尽：maxSteps=${budget.maxSteps}`
    if (this.visionLoops >= budget.maxIterations) {
      return `预算耗尽：maxIterations=${budget.maxIterations}`
    }
    if (this.visionCalls >= budget.visionBudget)
      return `预算耗尽：visionBudget=${budget.visionBudget}`
    if (this.tokens >= budget.tokenBudget) return `预算耗尽：tokenBudget=${budget.tokenBudget}`
    return null
  }

  private markStep(title: string): void {
    const run = this.currentRun
    if (!run) return
    const at = nowIso()
    for (const step of run.steps) {
      if (step.status === 'running') {
        step.status = 'done'
        step.completedAt = at
      }
    }
    const existing = run.steps.find((step) => step.title === title)
    if (existing) {
      existing.status = 'running'
      existing.startedAt = at
      existing.completedAt = undefined
    } else {
      const step: AgentStepRecord = {
        id: createId('step'),
        title,
        status: 'running',
        startedAt: at
      }
      run.steps.push(step)
    }
    this.emit({ kind: 'step', title, status: 'running' })
  }

  private collectChanges(): void {
    if (!this.currentRun) return
    for (const entry of this.deps.ctx.getProject().history.entries) {
      if (this.seenHistoryIds.has(entry.id)) continue
      this.seenHistoryIds.add(entry.id)
      if (entry.source === 'manual') continue
      this.changeLabels.push(entry.label)
    }
  }

  private pushTranscript(message: TextMessage): void {
    this.transcript.push(message)
  }

  private resetRunState(project: PublicationProject): void {
    this.transcript = []
    this.stepsUsed = 0
    this.visionLoops = 0
    this.visionCalls = 0
    this.tokens = 0
    this.changeLabels = []
    this.seenHistoryIds = new Set(project.history.entries.map((entry) => entry.id))
    this.modelFailures = 0
    this.pauseRequested = false
    this.stopRequested = false
    this.abort = new AbortController()
  }

  private transition(to: AgentStatus): void {
    assertTransition(this.statusValue, to)
    this.statusValue = to
    if (this.active && this.currentRun) this.currentRun.status = to
    this.emit({ kind: 'state', title: `Agent 状态：${to}`, status: 'done' })
  }

  private emit(event: ToolEvent): void {
    const timelineEvent: AgentTimelineEvent = { id: createId('evt'), at: nowIso(), ...event }
    this.deps.onEvent?.(timelineEvent)
    this.deps.ctx.emit(event)
  }
}
