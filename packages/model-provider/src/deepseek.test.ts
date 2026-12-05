import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { DeepSeekProvider } from './deepseek'

const API_KEY = 'local-test-key'

interface RecordedRequest {
  url: string
  authorization: string | null
  contentType: string | null
  body: Record<string, unknown>
}

function createFetch(responses: Response[]): {
  fetchImpl: typeof fetch
  requests: RecordedRequest[]
} {
  const requests: RecordedRequest[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers)
    const raw = typeof init?.body === 'string' ? init.body : ''
    requests.push({
      url: String(input),
      authorization: headers.get('authorization'),
      contentType: headers.get('content-type'),
      body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    })
    const next = responses[requests.length - 1]
    if (!next) throw new Error(`unexpected request #${requests.length}`)
    return next
  }
  return { fetchImpl, requests }
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

function completion(content: string, usage?: { prompt_tokens: number; completion_tokens: number }) {
  return jsonResponse({ choices: [{ message: { role: 'assistant', content } }], usage })
}

const schema = z.object({ title: z.string(), words: z.number() })

function expectRejection(promise: Promise<unknown>): Promise<Error> {
  return promise.then(
    () => {
      throw new Error('期望请求被拒绝，但实际成功了')
    },
    (cause: unknown) => cause as Error
  )
}

describe('DeepSeekProvider', () => {
  it('generateText 返回内容与 token 用量，并发出合规请求', async () => {
    const { fetchImpl, requests } = createFetch([
      completion('你好，北域', { prompt_tokens: 12, completion_tokens: 7 })
    ])
    const provider = new DeepSeekProvider({ apiKey: API_KEY, fetchImpl })

    const result = await provider.generateText({
      messages: [{ role: 'user', content: '写一句问候' }],
      temperature: 0.2,
      maxTokens: 64
    })

    expect(result.value).toBe('你好，北域')
    expect(result.usage.promptTokens).toBe(12)
    expect(result.usage.completionTokens).toBe(7)
    expect(result.usage.model).toBe('deepseek-flash')
    expect(result.usage.durationMs).toBeGreaterThanOrEqual(0)
    expect(provider.id).toBe('deepseek')

    const request = requests[0]
    expect(requests).toHaveLength(1)
    expect(request?.url).toBe('https://api.deepseek.com/chat/completions')
    expect(request?.authorization).toBe(`Bearer ${API_KEY}`)
    expect(request?.contentType).toBe('application/json')
    expect(request?.body['model']).toBe('deepseek-flash')
    expect(request?.body['max_tokens']).toBe(64)
    // 思考模式默认开启：显式声明 thinking + reasoning_effort，且此模式下 temperature 无效
    expect(request?.body['thinking']).toEqual({ type: 'enabled' })
    expect(request?.body['reasoning_effort']).toBe('low')
    expect(request?.body['temperature']).toBeUndefined()
  })

  it('关闭思考模式后才发送 temperature', async () => {
    const { fetchImpl, requests } = createFetch([completion('你好')])
    const provider = new DeepSeekProvider({
      apiKey: API_KEY,
      fetchImpl,
      thinking: false
    })

    await provider.generateText({
      messages: [{ role: 'user', content: '写一句问候' }],
      temperature: 0.2
    })

    expect(requests[0]?.body['thinking']).toEqual({ type: 'disabled' })
    expect(requests[0]?.body['reasoning_effort']).toBeUndefined()
    expect(requests[0]?.body['temperature']).toBe(0.2)
  })

  it('generateStructured 解析 ```json 围栏并通过 zod 校验', async () => {
    const { fetchImpl, requests } = createFetch([
      completion('```json\n{"title":"北域周报","words":120}\n```')
    ])
    const provider = new DeepSeekProvider({ apiKey: API_KEY, fetchImpl })

    const result = await provider.generateStructured({
      messages: [{ role: 'user', content: '生成标题' }],
      schema
    })

    expect(result.value).toEqual({ title: '北域周报', words: 120 })
    expect(requests).toHaveLength(1)
    expect(requests[0]?.body['response_format']).toEqual({ type: 'json_object' })
  })

  it('结构化校验失败时按配置的次数定向修复，随后抛出错误', async () => {
    const { fetchImpl, requests } = createFetch([
      completion('{"title":"北域周报","words":"很多"}'),
      completion('{"title":"北域周报","words":"还是很多"}')
    ])
    const provider = new DeepSeekProvider({
      apiKey: API_KEY,
      fetchImpl,
      structuredRepairAttempts: 1
    })

    const error = await expectRejection(
      provider.generateStructured({ messages: [{ role: 'user', content: '生成标题' }], schema })
    )

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toContain('校验失败')
    expect(error.message).toContain('已定向修复 1 次')
    expect(requests).toHaveLength(2)

    const retryMessages = requests[1]?.body['messages'] as Array<{ role: string; content: string }>
    expect(retryMessages.at(-1)?.role).toBe('user')
    expect(retryMessages.at(-1)?.content).toContain('words')
  })

  it('vision 使用 deepseek-flash 并发送多模态 content 数组', async () => {
    const { fetchImpl, requests } = createFetch([completion('图片里是一张海报')])
    const provider = new DeepSeekProvider({ apiKey: API_KEY, fetchImpl })

    const result = await provider.vision({
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '描述这张图' },
            { type: 'image_url', imageUrl: { url: 'data:image/png;base64,AAAA' } }
          ]
        }
      ]
    })

    expect(result.value).toBe('图片里是一张海报')
    expect(result.usage.model).toBe('deepseek-flash')
    expect(requests[0]?.body['model']).toBe('deepseek-flash')
    expect(requests[0]?.body['messages']).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: '描述这张图' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }
        ]
      }
    ])
  })

  it('HTTP 401 暴露状态码与厂商错误信息，且不含密钥', async () => {
    const { fetchImpl } = createFetch([
      jsonResponse(
        { error: { message: 'Authentication Fails', type: 'authentication_error' } },
        401
      )
    ])
    const provider = new DeepSeekProvider({ apiKey: API_KEY, fetchImpl })

    const error = await expectRejection(
      provider.generateText({ messages: [{ role: 'user', content: '你好' }] })
    )

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toContain('401')
    expect(error.message).toContain('Authentication Fails')
    expect(error.message).not.toContain(API_KEY)
  })

  it('已中止的 signal 会让请求失败且不发起网络调用', async () => {
    const { fetchImpl, requests } = createFetch([completion('不应被调用')])
    const provider = new DeepSeekProvider({ apiKey: API_KEY, fetchImpl })
    const controller = new AbortController()
    controller.abort()

    await expect(
      provider.generateText({
        messages: [{ role: 'user', content: '你好' }],
        signal: controller.signal
      })
    ).rejects.toThrow()
    expect(requests).toHaveLength(0)
  })
})
