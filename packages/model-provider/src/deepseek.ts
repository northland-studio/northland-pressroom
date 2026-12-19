import type {
  GenerateStructuredOptions,
  GenerateTextOptions,
  ModelProvider,
  ModelResult,
  ModelUsage,
  VisionMessage,
  VisionOptions
} from './provider'

/** REQUIRE：首个版本以 DeepSeek 为主模型，密钥由用户在本地配置，绝不上传 */
export interface DeepSeekProviderOptions {
  apiKey: string
  baseUrl?: string
  textModel?: string
  visionModel?: string
  /** 思考模式（官方默认开启，这里显式声明） */
  thinking?: boolean
  /** 思考强度：low / high / max（官方默认 high） */
  reasoningEffort?: 'low' | 'high' | 'max'
  /** 结构化输出失败后的定向修复次数（不含首次生成） */
  structuredRepairAttempts?: number
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

interface ChatCompletionRequest {
  model: string
  messages: unknown[]
  temperature?: number
  maxTokens?: number
  responseFormat?: { type: 'json_object' }
  signal?: AbortSignal
  /** 单次请求覆盖思考模式（视觉检查必须关闭，否则推理会吃掉 max_tokens） */
  thinking?: boolean
}

interface ChatCompletionResult {
  content: string
  usage: ModelUsage
}

interface ChatCompletionPayload {
  choices?: Array<{ message?: { content?: unknown; reasoning_content?: unknown } }>
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown }
}

type ImageDetail = 'low' | 'high' | 'auto'

type WireContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: ImageDetail } }

interface RequestSignal {
  signal: AbortSignal
  cleanup: () => void
}

const DEFAULT_BASE_URL = 'https://api.deepseek.com'
/** 官方当前目录：deepseek-flash（= DeepSeek-V4.1-Flash，原生视觉）与 deepseek-v4-pro */
const DEFAULT_TEXT_MODEL = 'deepseek-flash'
const DEFAULT_VISION_MODEL = 'deepseek-flash'
const DEFAULT_TIMEOUT_MS = 120_000
const DEFAULT_REPAIR_ATTEMPTS = 3
const MAX_ERROR_BODY_LENGTH = 500
const JSON_INSTRUCTION = '请只输出一个 JSON 对象，不要输出解释性文字或 Markdown 代码块。'

export class DeepSeekProvider implements ModelProvider {
  readonly id = 'deepseek'
  readonly textModel: string
  readonly visionModel: string

  private readonly apiKey: string
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly thinking: boolean
  private readonly reasoningEffort: 'low' | 'high' | 'max'
  private readonly repairAttempts: number

  constructor(options: DeepSeekProviderOptions) {
    this.apiKey = options.apiKey
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.textModel = options.textModel ?? DEFAULT_TEXT_MODEL
    this.visionModel = options.visionModel ?? DEFAULT_VISION_MODEL
    this.thinking = options.thinking ?? true
    this.reasoningEffort = options.reasoningEffort ?? 'low'
    this.repairAttempts = Math.max(0, options.structuredRepairAttempts ?? DEFAULT_REPAIR_ATTEMPTS)
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  async generateText(options: GenerateTextOptions): Promise<ModelResult<string>> {
    const completion = await this.chatCompletion({
      model: this.textModel,
      messages: options.messages,
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      signal: options.signal
    })
    return { value: completion.content, usage: completion.usage }
  }

  async generateStructured<T>(options: GenerateStructuredOptions<T>): Promise<ModelResult<T>> {
    const baseMessages: unknown[] = [
      ...options.messages,
      { role: 'user', content: JSON_INSTRUCTION }
    ]
    let messages = baseMessages
    let issues: string[] = []

    for (let attempt = 0; attempt <= this.repairAttempts; attempt++) {
      const completion = await this.chatCompletion({
        model: this.textModel,
        messages,
        temperature: options.temperature,
        maxTokens: options.maxTokens,
        responseFormat: { type: 'json_object' },
        signal: options.signal
      })

      const candidate = extractJson(completion.content)
      const parsed = candidate === undefined ? undefined : options.schema.safeParse(candidate)
      if (parsed?.success) {
        return { value: parsed.data, usage: completion.usage }
      }

      issues =
        parsed === undefined
          ? ['响应不是合法的 JSON']
          : parsed.error.issues.map(
              (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`
            )

      messages = [
        ...baseMessages,
        {
          role: 'user',
          content: `上一次输出未通过校验，请修正后重新只输出 JSON 对象。问题：\n${issues.join('\n')}`
        }
      ]
    }

    throw new Error(
      `DeepSeek 结构化输出校验失败（已定向修复 ${this.repairAttempts} 次）：${issues.join('；')}`
    )
  }

  async vision(options: VisionOptions): Promise<ModelResult<string>> {
    const completion = await this.chatCompletion({
      model: this.visionModel,
      messages: toWireVisionMessages(options.messages),
      maxTokens: options.maxTokens,
      signal: options.signal,
      // 视觉检查要的是结构化 JSON：关闭思考，避免推理 token 挤掉正文
      thinking: false
    })
    return { value: completion.content, usage: completion.usage }
  }

  // ------------------------------------------------------------------ 内部

  private async chatCompletion(request: ChatCompletionRequest): Promise<ChatCompletionResult> {
    const body: Record<string, unknown> = { model: request.model, messages: request.messages }
    const thinking = request.thinking ?? this.thinking
    if (thinking) {
      // 思考模式：显式开启 + 指定强度；此模式下 temperature 等采样参数无效（官方说明）
      body['thinking'] = { type: 'enabled' }
      body['reasoning_effort'] = this.reasoningEffort
    } else {
      body['thinking'] = { type: 'disabled' }
      if (request.temperature !== undefined) body['temperature'] = request.temperature
    }
    if (request.maxTokens !== undefined) body['max_tokens'] = request.maxTokens
    if (request.responseFormat !== undefined) body['response_format'] = request.responseFormat

    const startedAt = Date.now()
    const { signal, cleanup } = createRequestSignal(request.signal, this.timeoutMs)

    try {
      if (signal.aborted) throw toAbortError(signal.reason)

      const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        signal
      })

      const raw = await response.text()
      if (!response.ok) {
        throw new Error(
          `DeepSeek 请求失败（HTTP ${response.status}）：${describeStatus(response.status)}${describeErrorBody(raw, this.apiKey)}`
        )
      }

      const payload = safeJsonParse(raw) as ChatCompletionPayload | undefined
      return {
        content: readContent(payload),
        usage: {
          promptTokens: readTokenCount(payload?.usage?.prompt_tokens),
          completionTokens: readTokenCount(payload?.usage?.completion_tokens),
          durationMs: Date.now() - startedAt,
          model: request.model
        }
      }
    } finally {
      cleanup()
    }
  }
}

// ---------------------------------------------------------------------- 工具

function toWireVisionMessages(
  messages: VisionMessage[]
): Array<{ role: string; content: WireContentPart[] }> {
  return messages.map((message) => ({
    role: message.role,
    content: message.content.map((part): WireContentPart => {
      if (part.type === 'text') return { type: 'text', text: part.text }
      return { type: 'image_url', image_url: readImageUrl(part) }
    })
  }))
}

function readImageUrl(part: {
  imageUrl?: { url?: string; detail?: ImageDetail }
  image_url?: { url?: string; detail?: ImageDetail }
}): { url: string; detail?: ImageDetail } {
  const source = part.imageUrl ?? part.image_url
  const url = source?.url
  if (typeof url !== 'string' || !/^(data:image\/|https?:\/\/)/i.test(url)) {
    throw new Error('DeepSeek 视觉输入仅支持 data:image/... 或 http(s):// 图片地址')
  }
  return source?.detail === undefined ? { url } : { url, detail: source.detail }
}

/** 容忍 ```json 围栏代码块 */
function extractJson(content: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(content.trim())
  const candidate = fenced?.[1]?.trim() ?? content.trim()
  return safeJsonParse(candidate)
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function readContent(payload: ChatCompletionPayload | undefined): string {
  const message = payload?.choices?.[0]?.message
  const content = message?.content
  if (typeof content === 'string' && content.trim().length > 0) return content
  const reasoning = message?.reasoning_content
  if (typeof reasoning === 'string' && reasoning.trim().length > 0) {
    throw new Error('DeepSeek 只返回了推理内容、正文为空：请关闭思考模式或提高 max_tokens')
  }
  throw new Error('DeepSeek 响应缺少 choices[0].message.content 字符串')
}

function readTokenCount(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined
}

function describeStatus(status: number): string {
  if (status === 401) return 'API Key 无效或已失效，请到设置里重新填写。'
  if (status === 402) return '账户余额不足，请充值后重试。'
  if (status === 429) return '请求过于频繁，请稍后重试。'
  return ''
}

function describeErrorBody(raw: string, apiKey: string): string {
  const body = raw.length > MAX_ERROR_BODY_LENGTH ? `${raw.slice(0, MAX_ERROR_BODY_LENGTH)}…` : raw
  return apiKey.length > 0 ? body.split(apiKey).join('[redacted]') : body
}

function toAbortError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error('DeepSeek 请求已中止')
}

function createRequestSignal(external: AbortSignal | undefined, timeoutMs: number): RequestSignal {
  const timeoutController = new AbortController()
  const timer = setTimeout(() => {
    timeoutController.abort(new Error(`DeepSeek 请求超时（${timeoutMs}ms）`))
  }, timeoutMs)

  const sources = external ? [external, timeoutController.signal] : [timeoutController.signal]
  const combine = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any

  if (typeof combine === 'function') {
    return { signal: combine.call(AbortSignal, sources), cleanup: () => clearTimeout(timer) }
  }

  const controller = new AbortController()
  const removeListeners = sources.map((source) => {
    const listener = (): void => controller.abort(source.reason)
    source.addEventListener('abort', listener)
    return () => source.removeEventListener('abort', listener)
  })
  const aborted = sources.find((source) => source.aborted)
  if (aborted) controller.abort(aborted.reason)

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      for (const remove of removeListeners) remove()
    }
  }
}
