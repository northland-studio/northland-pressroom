/**
 * DeepSeek 接入：统一走 Mastra 的 OpenAI 兼容端点。
 *
 * - API Key 由 Electron 主进程从系统安全存储读出后注入，不写环境变量、不进 Git；
 * - 模型参数集中在这里，Agent 业务层不出现 DeepSeek 特有逻辑；
 * - 换厂商只需要换这里的 model 配置（id / url / apiKey）。
 */

export interface DeepSeekModelOptions {
  apiKey: string
  /** 官方模型 ID，例如 deepseek-flash */
  model: string
  baseUrl?: string
  headers?: Record<string, string>
}

export interface OpenAICompatibleModel {
  id: string
  url: string
  apiKey: string
  headers?: Record<string, string>
}

const DEFAULT_BASE_URL = 'https://api.deepseek.com'

export function createDeepSeekModel(options: DeepSeekModelOptions): OpenAICompatibleModel {
  const base = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
  return {
    id: `deepseek/${options.model}`,
    url: base.endsWith('/v1') ? base : `${base}/v1`,
    apiKey: options.apiKey,
    ...(options.headers ? { headers: options.headers } : {})
  }
}

export interface DeepSeekProviderOptions {
  thinking: boolean
  reasoningEffort: 'low' | 'high' | 'max'
}

/**
 * providerOptions 的 key 取 model id 的第一段（deepseek）。
 *
 * - `thinking` 作为原始字段透传到请求体（已实测）；
 * - 推理强度必须用 Mastra 识别的 `reasoningEffort`（驼峰），写成 snake_case 会被丢弃（已实测）。
 */
export function deepSeekProviderOptions(
  options: DeepSeekProviderOptions
): Record<string, Record<string, unknown>> {
  return {
    deepseek: options.thinking
      ? { thinking: { type: 'enabled' }, reasoningEffort: options.reasoningEffort }
      : { thinking: { type: 'disabled' } }
  }
}
