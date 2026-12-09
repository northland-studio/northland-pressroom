/** 应用设置（不含任何密钥；API Key 与 OAuth 令牌走系统凭据管理器） */

export interface AppSettings {
  model: {
    textModel: string
    visionModel: string
    /** 思考模式（官方默认开启） */
    thinking: boolean
    reasoningEffort: 'low' | 'high' | 'max'
    /** 结构化输出失败后的定向修复次数（不含首次生成） */
    structuredRepairAttempts: number
  }
  agent: {
    maxSteps: number
    maxIterations: number
    tokenBudget: number
    visionBudget: number
    retryLimit: number
    /** 启用的排版 skill id（内置或用户目录里的外部 skill） */
    skillIds: string[]
    /** agent：总编辑自由编排；workflow：标准出版流程 + 人工审阅 */
    mode: 'agent' | 'workflow'
  }
  ui: {
    theme: 'dark' | 'light'
  }
  /** 最近打开的项目文件（最多 10 条，仅本机） */
  recentFiles: string[]
}

export const DEFAULT_SETTINGS: AppSettings = {
  model: {
    textModel: 'deepseek-flash',
    visionModel: 'deepseek-flash',
    thinking: true,
    reasoningEffort: 'low',
    structuredRepairAttempts: 3
  },
  agent: {
    maxSteps: 80,
    maxIterations: 5,
    tokenBudget: 400_000,
    visionBudget: 5,
    retryLimit: 2,
    skillIds: ['newspaper'],
    mode: 'agent'
  },
  ui: {
    theme: 'dark'
  },
  recentFiles: []
}

function number(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.round(parsed), min), max)
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback
}

/** skill id 列表：去重、去掉空串；非法输入回退到默认 */
function skillIds(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback
  const ids = [
    ...new Set(
      value
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id) => id.trim())
    )
  ]
  return ids.length > 0 ? ids : fallback
}

/** 近期文件：去重、只留字符串、最多 10 条 */
function recentFiles(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback
  const paths = [
    ...new Set(
      value
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim())
    )
  ]
  return paths.slice(0, 10)
}

/** 与默认值深度合并并做基本校验，非法值一律回退到默认 */
export function mergeSettings(partial: unknown): AppSettings {
  const input = (partial ?? {}) as Record<string, unknown>
  const model = (input['model'] ?? {}) as Record<string, unknown>
  const agent = (input['agent'] ?? {}) as Record<string, unknown>
  const ui = (input['ui'] ?? {}) as Record<string, unknown>

  const effort = model['reasoningEffort']
  const theme = ui['theme']

  return {
    model: {
      textModel: text(model['textModel'], DEFAULT_SETTINGS.model.textModel),
      visionModel: text(model['visionModel'], DEFAULT_SETTINGS.model.visionModel),
      thinking:
        typeof model['thinking'] === 'boolean'
          ? model['thinking']
          : DEFAULT_SETTINGS.model.thinking,
      reasoningEffort:
        effort === 'low' || effort === 'high' || effort === 'max'
          ? effort
          : DEFAULT_SETTINGS.model.reasoningEffort,
      structuredRepairAttempts: number(
        model['structuredRepairAttempts'],
        DEFAULT_SETTINGS.model.structuredRepairAttempts,
        0,
        10
      )
    },
    agent: {
      maxSteps: number(agent['maxSteps'], DEFAULT_SETTINGS.agent.maxSteps, 1, 500),
      maxIterations: number(agent['maxIterations'], DEFAULT_SETTINGS.agent.maxIterations, 1, 20),
      tokenBudget: number(
        agent['tokenBudget'],
        DEFAULT_SETTINGS.agent.tokenBudget,
        1000,
        10_000_000
      ),
      visionBudget: number(agent['visionBudget'], DEFAULT_SETTINGS.agent.visionBudget, 0, 50),
      retryLimit: number(agent['retryLimit'], DEFAULT_SETTINGS.agent.retryLimit, 0, 10),
      skillIds: skillIds(agent['skillIds'], DEFAULT_SETTINGS.agent.skillIds),
      mode: agent['mode'] === 'workflow' ? 'workflow' : 'agent'
    },
    ui: {
      theme: theme === 'light' || theme === 'dark' ? theme : DEFAULT_SETTINGS.ui.theme
    },
    recentFiles: recentFiles(input['recentFiles'], DEFAULT_SETTINGS.recentFiles)
  }
}
