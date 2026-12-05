import { createId, err, nowIso, ok, type Result } from '@pressroom/shared'
import { publicationProjectSchema, xpressFileSchema } from './schema'
import type { Canvas, PublicationProject } from './types'

export const DEFAULT_CANVAS: Canvas = { width: 2480, height: 3508, unit: 'px', dpi: 300 }

export interface CreateProjectInput {
  publicationType: string
  title: string
  issue?: string
  canvas?: Canvas
}

export function createEmptyProject(input: CreateProjectInput): PublicationProject {
  const at = nowIso()
  return {
    id: createId('proj'),
    publicationType: input.publicationType,
    title: input.title,
    issue: input.issue,
    canvas: input.canvas ?? { ...DEFAULT_CANVAS },
    regions: [],
    elements: [],
    assets: [],
    metadata: {
      publicationType: input.publicationType,
      title: input.title,
      issue: input.issue,
      status: 'draft',
      version: 1,
      createdAt: at,
      updatedAt: at
    },
    sourceRefs: [],
    agentState: { status: 'idle', updatedAt: at },
    history: { entries: [], cursor: -1 },
    checks: [],
    createdAt: at,
    updatedAt: at
  }
}

export function validateProject(project: unknown): Result<PublicationProject, string> {
  const parsed = publicationProjectSchema.safeParse(project)
  if (!parsed.success) {
    return err(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  }
  return ok(parsed.data)
}

/** 序列化为 .xpress 文本（原子写入由调用方负责） */
export function serializeProject(project: PublicationProject): string {
  return JSON.stringify(
    { format: 'northland-pressroom/xpress', version: 1, savedAt: nowIso(), project },
    null,
    2
  )
}

export function parseProject(text: string): Result<PublicationProject, string> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return err(`不是合法 JSON：${(e as Error).message}`)
  }
  const parsed = xpressFileSchema.safeParse(raw)
  if (!parsed.success) {
    return err(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  }
  return ok(parsed.data.project)
}
