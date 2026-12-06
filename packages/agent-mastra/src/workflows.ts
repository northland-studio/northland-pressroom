/**
 * 出版工作流：标准出版流程的编排（计划 → 素材 → 排版 → 人工审阅 → 收尾）。
 *
 * - 动态性来自两处：总编辑在 plan 步骤里决定是否需要素材搜集（可跳过），
 *   以及 Host 的 agent 模式（总编辑自由委派、可回退到任意环节）；
 * - 人工审阅用 Mastra 原生 suspend/resume 实现，状态快照存 storage，可跨重启恢复；
 * - 每个步骤只调用 Agent 与工具，不直接改写项目。
 */
import { createStep, createWorkflow } from '@mastra/core/workflows'
import type { Agent } from '@mastra/core/agent'
import type { AgentTimelineEvent } from '@pressroom/agent-core'
import { createId, nowIso } from '@pressroom/shared'
import { z } from 'zod'

export interface PublicationWorkflowDeps {
  editor: Agent
  editorial: Agent
  design: Agent
  emit: (event: AgentTimelineEvent) => void
  /** 人工审阅：挂起等待用户决定 */
  requestReview: (summary: string) => Promise<{ approved: boolean; note?: string }>
  maxSteps: number
}

const goalSchema = z.object({ goal: z.string() })
const planSchema = z.object({
  goal: z.string(),
  needsResearch: z.boolean(),
  summary: z.string()
})
const contentSchema = z.object({ goal: z.string(), plan: z.string(), content: z.string() })
const layoutSchema = z.object({
  goal: z.string(),
  plan: z.string(),
  content: z.string(),
  report: z.string()
})
const reviewSchema = z.object({ approved: z.boolean(), note: z.string().optional() })

function stepEvent(
  deps: PublicationWorkflowDeps,
  title: string,
  status: AgentTimelineEvent['status'],
  detail?: string
): void {
  deps.emit({ id: createId('evt'), at: nowIso(), kind: 'step', title, detail, status })
}

function extractJson(text: string): Record<string, unknown> | undefined {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text.trim())
  const candidate = fenced?.[1]?.trim() ?? text.trim()
  try {
    const parsed: unknown = JSON.parse(candidate)
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

export function createPublicationWorkflow(deps: PublicationWorkflowDeps) {
  const planStep = createStep({
    id: 'plan',
    inputSchema: goalSchema,
    outputSchema: planSchema,
    execute: async ({ inputData }) => {
      stepEvent(deps, '任务理解与计划', 'running')
      const result = await deps.editor.generate(
        `为下面的出版任务制定计划，只输出一个 JSON 对象：{ "needsResearch": boolean, "summary": string }。` +
          `needsResearch 表示是否需要检索投稿与知识库。任务：${inputData.goal}`,
        { maxSteps: 2 } as never
      )
      const parsed = extractJson(result.text)
      stepEvent(deps, '任务理解与计划', 'done', result.text.slice(0, 300))
      return {
        goal: inputData.goal,
        needsResearch: parsed?.['needsResearch'] !== false,
        summary:
          typeof parsed?.['summary'] === 'string' ? parsed['summary'] : result.text.slice(0, 300)
      }
    }
  })

  const researchStep = createStep({
    id: 'research',
    inputSchema: planSchema,
    outputSchema: contentSchema,
    execute: async ({ inputData }) => {
      if (!inputData.needsResearch) {
        stepEvent(deps, '素材搜集（按计划跳过）', 'skipped')
        return { goal: inputData.goal, plan: inputData.summary, content: '' }
      }
      stepEvent(deps, '素材搜集与内容撰写', 'running')
      const result = await deps.editorial.generate(
        `按计划完成素材搜集与内容撰写，产出可直接排版的标题、导语与正文，并标注来源。\n` +
          `任务：${inputData.goal}\n计划：${inputData.summary}`,
        { maxSteps: deps.maxSteps } as never
      )
      stepEvent(deps, '素材搜集与内容撰写', 'done', result.text.slice(0, 300))
      return { goal: inputData.goal, plan: inputData.summary, content: result.text }
    }
  })

  const layoutStep = createStep({
    id: 'layout',
    inputSchema: contentSchema,
    outputSchema: layoutSchema,
    execute: async ({ inputData }) => {
      stepEvent(deps, '版面规划与排版执行', 'running')
      const result = await deps.design.generate(
        `根据以下内容完成版面规划与排版，并运行 run_programmatic_check 与 run_visual_check。\n` +
          `任务：${inputData.goal}\n计划：${inputData.plan}\n内容：\n${inputData.content}`,
        { maxSteps: deps.maxSteps } as never
      )
      stepEvent(deps, '版面规划与排版执行', 'done', result.text.slice(0, 300))
      return { ...inputData, report: result.text }
    }
  })

  const reviewStep = createStep({
    id: 'review',
    inputSchema: layoutSchema,
    outputSchema: layoutSchema,
    resumeSchema: reviewSchema,
    suspendSchema: z.object({ summary: z.string() }),
    execute: async ({ inputData, resumeData, suspend }) => {
      if (resumeData === undefined) {
        stepEvent(deps, '等待人工审阅', 'pending')
        return await suspend({ summary: inputData.report.slice(0, 600) })
      }
      stepEvent(
        deps,
        resumeData.approved ? '人工审阅通过' : '人工审阅退回',
        'done',
        resumeData.note
      )
      return {
        ...inputData,
        report: `${inputData.report}\n人工审阅：${resumeData.approved ? '通过' : '退回'} ${resumeData.note ?? ''}`
      }
    }
  })

  return createWorkflow({
    id: 'publication-workflow',
    inputSchema: goalSchema,
    outputSchema: layoutSchema
  })
    .then(planStep)
    .then(researchStep)
    .then(layoutStep)
    .then(reviewStep)
    .commit()
}
