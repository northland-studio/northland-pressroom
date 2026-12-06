import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TOOLS } from '@pressroom/agent-tools'
import type { AgentToolDefinition, ToolContext, ToolEvent } from '@pressroom/agent-tools'
import type {
  GenerateStructuredOptions,
  ModelProvider,
  ModelResult,
  TextMessage
} from '@pressroom/model-provider'
import { addElement, createEmptyProject } from '@pressroom/publication-schema'
import type { OperationResult, PublicationElement } from '@pressroom/publication-schema'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { DEFAULT_BUDGET } from './run'
import type { AgentBudget } from './run'
import { AgentRuntime } from './runtime'
import type { AgentTimelineEvent } from './runtime'

interface ScriptedAction {
  thought: string
  step: string
  tool: string
  input: unknown
  done: boolean
}

function createProvider(actions: ScriptedAction[]) {
  const calls: TextMessage[][] = []
  let index = 0
  const provider: ModelProvider = {
    id: 'scripted',
    textModel: 'scripted-text',
    visionModel: 'scripted-vision',
    generateText: async () => ({ value: '', usage: { durationMs: 0, model: 'scripted-text' } }),
    async generateStructured<T>(options: GenerateStructuredOptions<T>): Promise<ModelResult<T>> {
      const action = actions[Math.min(index, actions.length - 1)]
      index += 1
      calls.push(options.messages)
      if (!action) throw new Error('脚本为空')
      // 用 runtime 自己的 schema 校验脚本动作，保证契约一致
      return {
        value: options.schema.parse(action),
        usage: { durationMs: 1, model: 'scripted-text', promptTokens: 10, completionTokens: 5 }
      }
    },
    vision: async () => ({
      value: JSON.stringify({ crowded: false, notes: [] }),
      usage: { durationMs: 1, model: 'scripted-vision' }
    })
  }
  return { provider, calls }
}

function createHarness(budget: AgentBudget = DEFAULT_BUDGET) {
  const project = createEmptyProject({ publicationType: 'newspaper', title: '测试刊' })
  project.pages[0]?.regions.push({
    id: 'r_agent',
    type: 'agent_workspace',
    name: '工作区',
    x: 0,
    y: 0,
    width: 800,
    height: 600,
    locked: false
  })

  let current = project
  const events: ToolEvent[] = []
  const timeline: AgentTimelineEvent[] = []
  const harness = {
    events,
    timeline,
    onCommit: undefined as (() => void) | undefined,
    getProject: () => current,
    commit: (result: OperationResult) => {
      if (result.changed) current = result.project
      harness.onCommit?.()
    },
    ctx: undefined as unknown as ToolContext
  }
  harness.ctx = {
    getProject: harness.getProject,
    commit: harness.commit,
    checks: { run: () => [] },
    render: {
      buildDocument: (target) => ({
        html: '<html></html>',
        width: target.pages[0]?.canvas.width ?? 0,
        height: target.pages[0]?.canvas.height ?? 0
      }),
      render: async (target) => ({
        filePath: join(tmpdir(), 'never-rendered.png'),
        width: target.pages[0]?.canvas.width ?? 0,
        height: target.pages[0]?.canvas.height ?? 0,
        bytes: 0
      })
    },
    provider: {
      id: 'ctx-fake',
      textModel: 'ctx-text',
      visionModel: 'ctx-vision',
      generateText: async () => ({ value: '', usage: { durationMs: 0, model: 'ctx-text' } }),
      generateStructured: async () => {
        throw new Error('未使用')
      },
      vision: async () => ({ value: '{}', usage: { durationMs: 0, model: 'ctx-vision' } })
    },
    site: null,
    requestApproval: async () => {
      throw new Error('审批必须由 runtime 接管')
    },
    emit: (event) => events.push(event),
    budget,
    shouldStop: () => false,
    outDir: tmpdir()
  }
  return harness
}

async function waitFor<T>(read: () => T | undefined, timeoutMs = 2000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = read()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等待超时')
}

function manualElement(id: string): PublicationElement {
  return {
    id,
    type: 'Text',
    x: 0,
    y: 0,
    width: 400,
    height: 80,
    rotation: 0,
    zIndex: 1,
    visible: true,
    locked: false,
    content: '人工编辑',
    style: {},
    regionId: 'r_agent',
    sourceRef: null
  }
}

describe('AgentRuntime', () => {
  it('创建文本元素后结束运行', async () => {
    const harness = createHarness()
    const { provider } = createProvider([
      {
        thought: '先放标题',
        step: '版面执行',
        tool: 'create_text',
        input: { regionId: 'r_agent', text: '头版标题' },
        done: false
      },
      { thought: '完成', step: '终审', tool: 'finish', input: {}, done: true }
    ])
    const runtime = new AgentRuntime({ provider, tools: AGENT_TOOLS, ctx: harness.ctx })

    const run = await runtime.start('完成头版')

    expect(run.status).toBe('completed')
    expect(runtime.status).toBe('completed')
    expect(run.toolCalls).toHaveLength(1)
    expect(run.toolCalls[0]?.tool).toBe('create_text')
    expect(run.toolCalls[0]?.error).toBeUndefined()
    expect(run.completedAt).toBeDefined()
    expect(run.finalChanges).toContain('新建 Text 元素')
    expect(harness.getProject().pages[0]?.elements).toHaveLength(1)
  })

  it('暂停后不再发起新的 Tool Call，恢复时重读项目状态', async () => {
    const harness = createHarness()
    const { provider, calls } = createProvider([
      {
        thought: '先放标题',
        step: '版面执行',
        tool: 'create_text',
        input: { regionId: 'r_agent', text: '头版标题' },
        done: false
      },
      {
        thought: '再放正文',
        step: '版面执行',
        tool: 'create_text',
        input: { regionId: 'r_agent', text: '正文' },
        done: false
      },
      { thought: '完成', step: '终审', tool: 'finish', input: {}, done: true }
    ])
    const runtime = new AgentRuntime({ provider, tools: AGENT_TOOLS, ctx: harness.ctx })
    let pausedOnce = false
    harness.onCommit = () => {
      if (pausedOnce) return
      pausedOnce = true
      runtime.pause()
    }

    const paused = await runtime.start('完成头版')

    expect(paused.status).toBe('paused')
    expect(runtime.status).toBe('paused')
    expect(paused.toolCalls).toHaveLength(1)
    expect(harness.getProject().pages[0]?.elements).toHaveLength(1)

    // 人工接管期间直接编辑项目，属于合法状态变更
    harness.commit(addElement(harness.getProject(), manualElement('el_human_edit'), 'manual'))
    const beforeResume = calls.length

    const resumed = await runtime.resume()

    expect(resumed.status).toBe('completed')
    expect(resumed.toolCalls).toHaveLength(2)
    expect(JSON.stringify(calls[beforeResume])).toContain('el_human_edit')
    expect(harness.getProject().pages[0]?.elements).toHaveLength(3)
  })

  it('工具报错重试到 retryLimit 后升级为人工介入', async () => {
    const harness = createHarness({ ...DEFAULT_BUDGET, retryLimit: 2 })
    let executions = 0
    const failing: AgentToolDefinition = {
      name: 'get_project',
      description: '总是失败',
      input: z.object({}),
      permission: 'modify_workspace',
      execute: async () => {
        executions += 1
        throw new Error('boom')
      }
    }
    const { provider } = createProvider([
      { thought: '读取项目', step: '信息收集', tool: 'get_project', input: {}, done: false },
      { thought: '放弃', step: '终审', tool: 'finish', input: {}, done: true }
    ])
    const runtime = new AgentRuntime({
      provider,
      tools: [failing],
      ctx: harness.ctx,
      onEvent: (event) => harness.timeline.push(event)
    })

    const run = await runtime.start('测试错误处理')

    expect(executions).toBe(3)
    expect(run.toolCalls).toHaveLength(1)
    expect(run.toolCalls[0]?.retryCount).toBe(2)
    expect(run.toolCalls[0]?.resolution).toBe('human_intervention')
    expect(run.errors).toHaveLength(1)
    expect(harness.timeline.some((event) => event.kind === 'error')).toBe(true)
    expect(run.status).toBe('completed')
  })

  it('模型自造工具名时不终止运行，错误回灌后由模型改用合法工具', async () => {
    const harness = createHarness()
    const { provider, calls } = createProvider([
      {
        thought: '登记来源',
        step: '事实核查',
        tool: 'create_source_reference',
        input: { title: '某条投稿' },
        done: false
      },
      { thought: '完成', step: '终审', tool: 'finish', input: {}, done: true }
    ])
    const runtime = new AgentRuntime({
      provider,
      tools: AGENT_TOOLS,
      ctx: harness.ctx,
      onEvent: (event) => harness.timeline.push(event)
    })

    const run = await runtime.start('测试未知工具')

    expect(run.status).toBe('completed')
    expect(run.toolCalls).toHaveLength(1)
    expect(run.toolCalls[0]?.tool).toBe('create_source_reference')
    expect(run.toolCalls[0]?.resolution).toBe('unresolved')
    expect(run.toolCalls[0]?.error).toContain('未知工具')
    expect(run.toolCalls[0]?.error).toContain('create_text')
    // 下一轮模型能看到错误与合法工具清单
    expect(JSON.stringify(calls[1])).toContain('未知工具')
    expect(harness.timeline.some((event) => event.kind === 'error')).toBe(true)
  })

  it('系统提示列出可用工具并说明来源登记方式', async () => {
    const harness = createHarness()
    const { provider, calls } = createProvider([
      { thought: '完成', step: '终审', tool: 'finish', input: {}, done: true }
    ])
    const runtime = new AgentRuntime({ provider, tools: AGENT_TOOLS, ctx: harness.ctx })

    await runtime.start('检查提示词')

    const system = calls[0]?.[0]?.content ?? ''
    expect(system).toContain('不得自造工具名')
    expect(system).toContain('没有独立的来源登记工具')
    for (const tool of AGENT_TOOLS) expect(system).toContain(tool.name)
  })

  it('模型输出缺字段时用默认值补齐，pageId 别名归一后工具仍可执行', async () => {
    const harness = createHarness()
    const { provider } = createProvider([
      // 缺 thought / step / done，且把 page_id 写成 pageId
      { tool: 'get_regions', input: { pageId: 'page_1' } } as unknown as ScriptedAction,
      { thought: '完成', step: '终审', tool: 'finish', input: {}, done: true }
    ])
    const runtime = new AgentRuntime({ provider, tools: AGENT_TOOLS, ctx: harness.ctx })

    const run = await runtime.start('测试宽松解析')

    expect(run.status).toBe('completed')
    expect(run.toolCalls).toHaveLength(1)
    expect(run.toolCalls[0]?.tool).toBe('get_regions')
    expect(run.toolCalls[0]?.error).toBeUndefined()
  })

  it('模型输出无法解析时回灌错误并继续，连续失败才终止', async () => {
    const harness = createHarness()
    let calls = 0
    const provider: ModelProvider = {
      id: 'flaky',
      textModel: 'flaky-text',
      visionModel: 'flaky-vision',
      generateText: async () => ({ value: '', usage: { durationMs: 0, model: 'flaky-text' } }),
      generateStructured: async <T>() => {
        calls += 1
        if (calls === 1) throw new Error('DeepSeek 结构化输出校验失败：done: Required')
        return {
          value: {
            thought: '完成',
            step: '终审',
            tool: 'finish',
            input: {},
            done: true
          } as unknown as T,
          usage: { durationMs: 1, model: 'flaky-text' }
        }
      },
      vision: async () => ({ value: '{}', usage: { durationMs: 0, model: 'flaky-vision' } })
    }
    const runtime = new AgentRuntime({ provider, tools: AGENT_TOOLS, ctx: harness.ctx })

    const run = await runtime.start('测试失败回灌')

    expect(calls).toBe(2)
    expect(run.status).toBe('completed')
  })

  it('余额不足等致命错误立即终止运行', async () => {
    const harness = createHarness()
    const provider: ModelProvider = {
      id: 'broke',
      textModel: 'broke-text',
      visionModel: 'broke-vision',
      generateText: async () => ({ value: '', usage: { durationMs: 0, model: 'broke-text' } }),
      generateStructured: async () => {
        throw new Error('DeepSeek 请求失败（HTTP 402）：账户余额不足')
      },
      vision: async () => ({ value: '{}', usage: { durationMs: 0, model: 'broke-vision' } })
    }
    const runtime = new AgentRuntime({ provider, tools: AGENT_TOOLS, ctx: harness.ctx })

    const run = await runtime.start('测试致命错误')

    expect(run.status).toBe('failed')
    expect(run.errors[0]?.message).toContain('402')
  })

  it('maxSteps 耗尽时结束运行', async () => {
    const harness = createHarness({ ...DEFAULT_BUDGET, maxSteps: 1 })
    const { provider } = createProvider([
      { thought: '读取项目', step: '信息收集', tool: 'get_project', input: {}, done: false }
    ])
    const runtime = new AgentRuntime({ provider, tools: AGENT_TOOLS, ctx: harness.ctx })

    const run = await runtime.start('测试预算')

    expect(run.status).toBe('completed')
    expect(run.toolCalls).toHaveLength(1)
    expect(run.steps.some((step) => step.title.includes('maxSteps'))).toBe(true)
  })

  it('等待批准时进入 waiting_human，approve 后继续执行', async () => {
    const harness = createHarness()
    harness.commit(addElement(harness.getProject(), manualElement('el_x'), 'manual'))
    const { provider } = createProvider([
      {
        thought: '删除元素',
        step: '版面执行',
        tool: 'delete_element',
        input: { elementId: 'el_x' },
        done: false
      },
      { thought: '完成', step: '终审', tool: 'finish', input: {}, done: true }
    ])
    const runtime = new AgentRuntime({
      provider,
      tools: AGENT_TOOLS,
      ctx: harness.ctx,
      onEvent: (event) => harness.timeline.push(event)
    })

    const pending = runtime.start('删除元素')
    const approval = await waitFor(() =>
      harness.timeline.find((event) => event.kind === 'approval' && event.status === 'pending')
    )
    expect(runtime.status).toBe('waiting_human')
    runtime.approve((approval.raw as { id: string }).id, true)

    const run = await pending
    expect(run.status).toBe('completed')
    expect(harness.getProject().pages[0]?.elements).toHaveLength(0)
    expect(run.humanInterventions.some((item) => item.action === 'approved')).toBe(true)
  })
})
