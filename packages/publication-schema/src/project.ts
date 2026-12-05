import { createId, err, nowIso, ok, type Result } from '@pressroom/shared'
import {
  legacyXpressFileSchema,
  publicationProjectSchema,
  xpressFileSchema,
  type LegacyPublicationProject
} from './schema'
import type { Canvas, PublicationPage, PublicationProject } from './types'

export const DEFAULT_CANVAS: Canvas = { width: 2480, height: 3508, unit: 'px', dpi: 300 }

/** version 1 → version 2 时单页的固定 id */
export const MIGRATED_PAGE_ID = 'page_1'

export interface CreateProjectInput {
  publicationType: string
  title: string
  issue?: string
  canvas?: Canvas
  /** 初始页数，缺省 1 */
  pageCount?: number
}

export function createEmptyPage(
  canvas: Canvas,
  name: string,
  id: string = createId('page')
): PublicationPage {
  return { id, name, canvas: { ...canvas }, regions: [], elements: [] }
}

export function createEmptyProject(input: CreateProjectInput): PublicationProject {
  const at = nowIso()
  const canvas = input.canvas ?? { ...DEFAULT_CANVAS }
  const count = Math.max(1, Math.trunc(input.pageCount ?? 1))
  const pages = Array.from({ length: count }, (_, index) =>
    createEmptyPage(canvas, `第 ${index + 1} 页`, `page_${index + 1}`)
  )
  return {
    id: createId('proj'),
    publicationType: input.publicationType,
    title: input.title,
    issue: input.issue,
    pages,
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

/** 取页面：pageId 缺省时返回第一页；找不到返回 undefined */
export function getPage(project: PublicationProject, pageId?: string): PublicationPage | undefined {
  if (pageId === undefined) return project.pages[0]
  return project.pages.find((page) => page.id === pageId)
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
    { format: 'northland-pressroom/xpress', version: 2, savedAt: nowIso(), project },
    null,
    2
  )
}

/** version 1（单页）项目 → version 2（多页）项目：顶层版面数据包进唯一一页 */
export function migrateLegacyProject(legacy: LegacyPublicationProject): PublicationProject {
  const { canvas, background, regions, elements, history, ...rest } = legacy
  const page: PublicationPage = {
    id: MIGRATED_PAGE_ID,
    name: '第 1 页',
    canvas,
    regions,
    elements
  }
  if (background !== undefined) page.background = background
  return {
    ...rest,
    pages: [page],
    history: {
      cursor: history.cursor,
      entries: history.entries.map((entry) => ({
        ...entry,
        before: { pageId: MIGRATED_PAGE_ID, ...entry.before },
        after: { pageId: MIGRATED_PAGE_ID, ...entry.after }
      }))
    }
  }
}

function issuesOf(error: { issues: { path: (string | number)[]; message: string }[] }): string {
  return error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
}

export function parseProject(text: string): Result<PublicationProject, string> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return err(`不是合法 JSON：${(e as Error).message}`)
  }
  const version =
    typeof raw === 'object' && raw !== null ? (raw as { version?: unknown }).version : undefined
  if (version === 1) {
    const parsed = legacyXpressFileSchema.safeParse(raw)
    if (!parsed.success) return err(issuesOf(parsed.error))
    return ok(migrateLegacyProject(parsed.data.project))
  }
  const parsed = xpressFileSchema.safeParse(raw)
  if (!parsed.success) return err(issuesOf(parsed.error))
  return ok(parsed.data.project)
}
