import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { AgentTimelineEvent } from '@pressroom/agent-core'
import type { AgentToolDefinition, ToolContext } from '@pressroom/agent-tools'
import { MastraHost } from './host'

interface RecordedRequest {
  authorization: string | undefined
  body: Record<string, unknown>
}

type Turn =
  { kind: 'tool'; name: string; args: Record<string, unknown> } | { kind: 'text'; text: string }

let server: Server
let baseUrl = ''
const requests: RecordedRequest[] = []
let script: Turn[] = []

function sse(res: ServerResponse, chunks: unknown[]): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive'
  })
  for (const chunk of chunks) res.write(`data: ${JSON.stringify(chunk)}\n\n`)
  res.write('data: [DONE]\n\n')
  res.end()
}

function chunk(delta: Record<string, unknown>, finishReason: string | null): unknown {
  return {
    id: 'chatcmpl-test',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'deepseek-flash',
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  }
}

function respond(res: ServerResponse, turn: Turn, streaming: boolean): void {
  if (!streaming) {
    const content = turn.kind === 'text' ? turn.text : ''
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        id: 'chatcmpl-test',
        object: 'chat.completion',
        created: 1,
        model: 'deepseek-flash',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      })
    )
    return
  }
  if (turn.kind === 'text') {
    sse(res, [
      chunk({ role: 'assistant', content: turn.text }, null),
      chunk({}, 'stop'),
      {
        id: 'chatcmpl-test',
        object: 'chat.completion.chunk',
        created: 1,
        model: 'deepseek-flash',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      }
    ])
    return
  }
  sse(res, [
    chunk(
      {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: `call_${turn.name}`,
            type: 'function',
            function: { name: turn.name, arguments: JSON.stringify(turn.args) }
          }
        ]
      },
      null
    ),
    chunk({}, 'tool_calls')
  ])
}

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', (part: Buffer) => chunks.push(part))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      const body = raw.length > 0 ? (JSON.parse(raw) as Record<string, unknown>) : {}
      requests.push({ authorization: req.headers.authorization, body })
      const turn = script[Math.min(requests.length - 1, script.length - 1)]
      respond(res, turn ?? { kind: 'text', text: 'ok' }, body['stream'] === true)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${address.port}/v1`
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

function toolNamed(
  name: string,
  executions: string[],
  options: { requiresApproval?: boolean } = {}
): AgentToolDefinition {
  return {
    name,
    description: `${name} 测试工具`,
    input: z.object({ text: z.string().optional() }),
    permission: 'modify_workspace',
    requiresApproval: options.requiresApproval,
    execute: async (input: { text?: string }) => {
      executions.push(input.text ?? name)
      return { ok: true, tool: name }
    }
  } as unknown as AgentToolDefinition
}

function context(): ToolContext {
  return {} as ToolContext
}

function runOptions(): Parameters<MastraHost['start']>[1] {
  return {
    apiKey: 'test-key',
    model: 'deepseek-flash',
    baseUrl,
    thinking: true,
    reasoningEffort: 'low',
    maxSteps: 4
  }
}

async function waitFor(read: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (read()) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('等待超时')
}

describe('MastraHost', () => {
  it('走自定义 OpenAI 兼容端点，透传 apiKey 与思考参数，并执行工具', async () => {
    requests.length = 0
    script = [
      { kind: 'tool', name: 'get_project', args: { text: '你好' } },
      { kind: 'text', text: '完成' }
    ]
    const executions: string[] = []
    const events: AgentTimelineEvent[] = []
    const host = new MastraHost({
      getContext: context,
      emit: (event) => events.push(event),
      tools: [toolNamed('get_project', executions)]
    })

    await host.start('测试工具调用', runOptions())
    await waitFor(() => events.some((event) => event.title === 'Agent 状态：completed'))

    expect(executions).toEqual(['你好'])
    expect(requests[0]?.authorization).toBe('Bearer test-key')
    expect(requests[0]?.body['model']).toBe('deepseek-flash')
    expect(requests[0]?.body['thinking']).toEqual({ type: 'enabled' })
    expect(requests[0]?.body['reasoning_effort']).toBe('low')
    // 工具适配层自己发时间线事件，子 Agent 的调用也能被看到
    expect(
      events.some((event) => event.kind === 'tool' && event.title === '调用 get_project')
    ).toBe(true)
  })

  it('工作流模式：计划 → 跳过素材 → 排版 → 人工审阅挂起 → 批准后完成', async () => {
    requests.length = 0
    script = [
      { kind: 'text', text: '{"needsResearch": false, "summary": "直接排版"}' },
      { kind: 'text', text: '排版完成' }
    ]
    const events: AgentTimelineEvent[] = []
    const host = new MastraHost({
      getContext: context,
      emit: (event) => events.push(event),
      tools: [toolNamed('get_project', [])]
    })

    await host.start('制作今天的日报', { ...runOptions(), mode: 'workflow' })
    await waitFor(() => events.some((event) => event.title.includes('waiting_human')))
    expect(events.some((event) => event.title === '任务理解与计划')).toBe(true)
    expect(events.some((event) => event.title.includes('按计划跳过'))).toBe(true)
    expect(events.some((event) => event.title === '版面规划与排版执行')).toBe(true)
    // 渲染层靠 approval 事件给出「允许 / 拒绝」按钮
    const review = events.find((event) => event.kind === 'approval')
    const reviewId = String((review?.raw as { id?: string } | undefined)?.id ?? '')
    expect(reviewId.startsWith('review:')).toBe(true)

    host.approve(reviewId, true)
    await waitFor(() => events.some((event) => event.title === 'Agent 状态：completed'))
    expect(events.some((event) => event.title === '人工审阅通过')).toBe(true)
  })

  it('高风险工具挂起等待人工批准，批准后继续执行', async () => {
    requests.length = 0
    script = [
      { kind: 'tool', name: 'request_human_approval', args: { text: '删除' } },
      { kind: 'text', text: '完成' }
    ]
    const executions: string[] = []
    const events: AgentTimelineEvent[] = []
    const host = new MastraHost({
      getContext: context,
      emit: (event) => events.push(event),
      tools: [toolNamed('request_human_approval', executions, { requiresApproval: true })]
    })

    await host.start('测试审批', runOptions())
    const approval = await waitFor(() => {
      const found = events.find((event) => event.kind === 'approval')
      return found ? true : false
    }).then(() => events.find((event) => event.kind === 'approval'))

    expect(executions).toEqual([])
    const toolCallId = String((approval?.raw as { id?: string } | undefined)?.id ?? '')
    expect(toolCallId.length).toBeGreaterThan(0)
    // 渲染层只给带 pending 标记的事件渲染「允许 / 拒绝」按钮
    expect((approval?.raw as { pending?: boolean } | undefined)?.pending).toBe(true)

    host.approve(toolCallId, true)
    await waitFor(() => events.some((event) => event.title === 'Agent 状态：completed'))
    expect(executions).toEqual(['删除'])
  })
})

describe('MastraHost 本地持久化与重启恢复', () => {
  it('工作流挂起在人工审阅时退出，重启后能恢复并继续', async () => {
    requests.length = 0
    script = [
      { kind: 'text', text: '{"needsResearch": false, "summary": "直接排版"}' },
      { kind: 'text', text: '排版完成' }
    ]
    const dir = mkdtempSync(join(tmpdir(), 'pressroom-state-'))
    const firstEvents: AgentTimelineEvent[] = []
    const first = new MastraHost({
      getContext: context,
      emit: (event) => firstEvents.push(event),
      tools: [toolNamed('get_project', [])],
      stateDir: dir
    })

    await first.start('制作今天的日报', { ...runOptions(), mode: 'workflow' })
    await waitFor(() => firstEvents.some((event) => event.title.includes('waiting_human')))
    expect(first.isPersistent).toBe(true)
    // 模拟应用退出：不做任何审批，直接释放数据库句柄
    await first.dispose()

    const secondEvents: AgentTimelineEvent[] = []
    const second = new MastraHost({
      getContext: context,
      emit: (event) => secondEvents.push(event),
      tools: [toolNamed('get_project', [])],
      stateDir: dir
    })
    const summary = await second.restore({ ...runOptions(), mode: 'workflow' })
    expect(summary.persistent).toBe(true)
    expect(summary.approvals).toBe(1)

    const review = secondEvents.find((event) => event.kind === 'approval')
    const reviewId = String((review?.raw as { id?: string } | undefined)?.id ?? '')
    expect(reviewId.startsWith('review:')).toBe(true)

    second.approve(reviewId, true)
    await waitFor(() => secondEvents.some((event) => event.title === 'Agent 状态：completed'))
    expect(secondEvents.some((event) => event.title === '人工审阅通过')).toBe(true)
    await second.dispose()
  })

  it('工具审批挂起时退出，重启后批准能让工具真正执行', async () => {
    requests.length = 0
    script = [
      { kind: 'tool', name: 'request_human_approval', args: { text: '删除' } },
      { kind: 'text', text: '完成' }
    ]
    const dir = mkdtempSync(join(tmpdir(), 'pressroom-state-'))
    const firstEvents: AgentTimelineEvent[] = []
    const first = new MastraHost({
      getContext: context,
      emit: (event) => firstEvents.push(event),
      tools: [toolNamed('request_human_approval', [], { requiresApproval: true })],
      stateDir: dir
    })

    await first.start('测试审批恢复', runOptions())
    await waitFor(() => firstEvents.some((event) => event.kind === 'approval'))
    await first.dispose()

    const executions: string[] = []
    const secondEvents: AgentTimelineEvent[] = []
    const second = new MastraHost({
      getContext: context,
      emit: (event) => secondEvents.push(event),
      tools: [toolNamed('request_human_approval', executions, { requiresApproval: true })],
      stateDir: dir
    })
    const summary = await second.restore(runOptions())
    expect(summary.approvals).toBe(1)

    const approval = secondEvents.find((event) => event.kind === 'approval')
    const approvalId = String((approval?.raw as { id?: string } | undefined)?.id ?? '')
    expect(approvalId.startsWith('tool:')).toBe(true)
    expect(executions).toEqual([])

    second.approve(approvalId, true)
    await waitFor(() => secondEvents.some((event) => event.title === 'Agent 状态：completed'))
    expect(executions).toEqual(['删除'])
    await second.dispose()
  })

  it('上次运行仍在执行时退出，重启后标记为中断而不是假装能续跑', async () => {
    requests.length = 0
    script = [{ kind: 'text', text: '完成' }]
    const dir = mkdtempSync(join(tmpdir(), 'pressroom-state-'))
    const first = new MastraHost({
      getContext: context,
      emit: () => undefined,
      tools: [toolNamed('get_project', [])],
      stateDir: dir
    })
    await first.start('会被中断的运行', runOptions())
    // 运行中直接退出：日志里留下 running 状态
    await first.dispose()

    const events: AgentTimelineEvent[] = []
    const second = new MastraHost({
      getContext: context,
      emit: (event) => events.push(event),
      tools: [toolNamed('get_project', [])],
      stateDir: dir
    })
    const summary = await second.restore(runOptions())
    expect(summary.interrupted).toBeGreaterThanOrEqual(1)
    expect(events.some((event) => event.title.includes('上次运行被中断'))).toBe(true)
    await second.dispose()
  })
})
