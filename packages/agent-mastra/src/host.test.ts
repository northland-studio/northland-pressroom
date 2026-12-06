import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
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

function respond(res: ServerResponse, turn: Turn): void {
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
      requests.push({
        authorization: req.headers.authorization,
        body: raw.length > 0 ? (JSON.parse(raw) as Record<string, unknown>) : {}
      })
      const turn = script[Math.min(requests.length - 1, script.length - 1)]
      respond(res, turn ?? { kind: 'text', text: 'ok' })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${address.port}/v1`
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

function echoTool(executions: string[]): AgentToolDefinition {
  return {
    name: 'echo',
    description: '回显文本',
    input: z.object({ text: z.string() }),
    permission: 'modify_workspace',
    execute: async (input: { text: string }) => {
      executions.push(input.text)
      return { ok: true, echoed: input.text }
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
    maxSteps: 4,
    instructions: '你是测试 Agent'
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
      { kind: 'tool', name: 'echo', args: { text: '你好' } },
      { kind: 'text', text: '完成' }
    ]
    const executions: string[] = []
    const events: AgentTimelineEvent[] = []
    const host = new MastraHost({
      getContext: context,
      emit: (event) => events.push(event),
      tools: [echoTool(executions)]
    })

    await host.start('测试工具调用', runOptions())
    await waitFor(() => events.some((event) => event.title === 'Agent 状态：completed'))

    expect(executions).toEqual(['你好'])
    expect(requests[0]?.authorization).toBe('Bearer test-key')
    expect(requests[0]?.body['model']).toBe('deepseek-flash')
    expect(requests[0]?.body['thinking']).toEqual({ type: 'enabled' })
    expect(requests[0]?.body['reasoning_effort']).toBe('low')
    expect(events.some((event) => event.kind === 'tool')).toBe(true)
  })

  it('高风险工具挂起等待人工批准，批准后继续执行', async () => {
    requests.length = 0
    script = [
      { kind: 'tool', name: 'danger', args: { text: '删除' } },
      { kind: 'text', text: '完成' }
    ]
    const executions: string[] = []
    const events: AgentTimelineEvent[] = []
    const danger: AgentToolDefinition = {
      name: 'danger',
      description: '危险操作',
      input: z.object({ text: z.string() }),
      permission: 'modify_workspace',
      requiresApproval: true,
      execute: async (input: { text: string }) => {
        executions.push(input.text)
        return { ok: true }
      }
    } as unknown as AgentToolDefinition

    const host = new MastraHost({
      getContext: context,
      emit: (event) => events.push(event),
      tools: [danger]
    })

    await host.start('测试审批', runOptions())
    const approval = await waitFor(() => {
      const found = events.find((event) => event.kind === 'approval')
      return found ? true : false
    }).then(() => events.find((event) => event.kind === 'approval'))

    expect(executions).toEqual([])
    const toolCallId = String((approval?.raw as { id?: string } | undefined)?.id ?? '')
    expect(toolCallId.length).toBeGreaterThan(0)

    host.approve(toolCallId, true)
    await waitFor(() => events.some((event) => event.title === 'Agent 状态：completed'))
    expect(executions).toEqual(['删除'])
  })
})
