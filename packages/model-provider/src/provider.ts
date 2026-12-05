import type { z } from 'zod'

export interface TextMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface VisionMessage {
  role: 'system' | 'user'
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'image_url'; imageUrl: { url: string; detail?: 'low' | 'high' | 'auto' } }
  >
}

export interface GenerateTextOptions {
  messages: TextMessage[]
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
}

export interface GenerateStructuredOptions<T> extends GenerateTextOptions {
  schema: z.ZodType<T>
}

export interface VisionOptions {
  messages: VisionMessage[]
  maxTokens?: number
  signal?: AbortSignal
}

export interface ModelUsage {
  promptTokens?: number
  completionTokens?: number
  durationMs: number
  model: string
}

export interface ModelResult<T> {
  value: T
  usage: ModelUsage
}

/** REQUIRE 二十：业务代码不得写死到某一家模型 API */
export interface ModelProvider {
  readonly id: string
  readonly textModel: string
  readonly visionModel: string
  generateText(options: GenerateTextOptions): Promise<ModelResult<string>>
  generateStructured<T>(options: GenerateStructuredOptions<T>): Promise<ModelResult<T>>
  vision(options: VisionOptions): Promise<ModelResult<string>>
}

export class UnsupportedCapabilityError extends Error {
  constructor(provider: string, capability: string) {
    super(`模型提供方 ${provider} 不支持 ${capability}`)
    this.name = 'UnsupportedCapabilityError'
  }
}
