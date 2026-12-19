import { readFile } from 'node:fs/promises'
import { createId, nowIso } from '@pressroom/shared'
import {
  addElement,
  addPage,
  addRegion,
  deleteElement,
  deleteRegion,
  getPage,
  groupElements,
  moveElement,
  resizeElement,
  rotateElement,
  ungroupElements,
  updateElement,
  updateRegion
} from '@pressroom/publication-schema'
import type {
  ElementStyle,
  ElementType,
  OperationResult,
  PublicationAsset,
  PublicationElement,
  PublicationPage,
  PublicationProject,
  PublicationRegion,
  SourceKind,
  SourceReference
} from '@pressroom/publication-schema'
import { z } from 'zod'
import { FIELD_TOKENS } from '@pressroom/field-templates'
import { DEFAULT_LAYOUT_HINT, MIN_FONT_SIZE_DIVISOR } from './context'
import type { LayoutHint, ToolContext } from './context'
import type { AgentPermission, AgentToolDefinition, AgentToolName } from './registry'

/**
 * Agent Tools 实现。
 *
 * 统一约定：
 * - 每个工具先检查 ctx.shouldStop()，暂停 / 停止后不得再产生副作用；
 * - 读取类工具一律调用 ctx.getProject()，不缓存项目状态；
 * - 写入类工具只通过 operations 层（source: 'agent' / 'agent_batch'）修改版面，
 *   被拒绝时返回 { ok: false, reason }，不抛异常；
 * - 版面相关的工具都接受可选 `page_id`（缺省第一页）；Agent 可以新建页面（create_page），
 *   但不能复制 / 删除 / 移动 / 重命名页面；
 * - 所有返回值都是可 JSON 序列化的普通对象。
 */

interface ToolFailure {
  ok: false
  reason: string
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

interface LayoutIssue {
  kind: 'out_of_canvas' | 'region_overflow' | 'overlap' | 'empty_region'
  severity: 'error' | 'warning' | 'info'
  message: string
  elementIds?: string[]
  regionIds?: string[]
}

interface LayoutSpec extends Box {
  regionId: string
  type: ElementType
  content: string
  style: ElementStyle
  sourceRef: string | null
}

const STOPPED: ToolFailure = { ok: false, reason: 'agent_stopped' }

function failure(reason: string): ToolFailure {
  return { ok: false, reason }
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

function defineTool<S extends z.ZodTypeAny, O>(def: {
  name: AgentToolName
  description: string
  permission: AgentPermission
  input: S
  requiresApproval?: boolean
  execute(input: z.infer<S>, ctx: ToolContext): Promise<O>
}): AgentToolDefinition {
  return def
}

/** 统一提交：operations 层拒绝时返回原因，不抛异常 */
function commitOperation(ctx: ToolContext, result: OperationResult): ToolFailure | null {
  if (!result.changed) return failure(result.reason ?? '操作未生效')
  ctx.commit(result)
  return null
}

/**
 * operations 层只覆盖 regions / elements / history，没有 sourceRefs / assets 的写入口。
 * 引用与素材登记属于项目数据，这里以「直接 patch + ctx.commit」的方式落盘，
 * 保证每条引用可追溯（投稿 unverified；RAG / 素材库 verified）。
 */
function commitPatch(
  ctx: ToolContext,
  mutate: (project: PublicationProject) => PublicationProject
): void {
  const patched = mutate(ctx.getProject())
  ctx.commit({ project: { ...patched, updatedAt: nowIso() }, changed: true })
}

/** 投稿是潜在不可信来源；知识库与素材库属于已核验来源 */
function reliabilityOf(kind: SourceKind): 'unverified' | 'verified' {
  return kind === 'submission' ? 'unverified' : 'verified'
}

function findRegion(page: PublicationPage, regionId: string): PublicationRegion | undefined {
  return page.regions.find((region) => region.id === regionId)
}

function findElement(page: PublicationPage, elementId: string): PublicationElement | undefined {
  return page.elements.find((element) => element.id === elementId)
}

function nextZIndex(page: PublicationPage): number {
  return page.elements.reduce((max, element) => Math.max(max, element.zIndex), 0) + 1
}

/** 页面不存在时的统一拒绝原因（page_id 缺省表示第一页） */
function pageFailure(pageId: string | undefined): ToolFailure {
  return failure(`页面 ${pageId ?? ''} 不存在`)
}

function inside(outer: Box, inner: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  )
}

function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

function textHeight(text: string, style: ElementStyle): number {
  const fontSize = style.fontSize ?? 32
  const lineHeight = style.lineHeight ?? 1.4
  const lines = Math.max(1, text.split('\n').length)
  return Math.round(fontSize * lineHeight * lines)
}

function resolveLayout(
  region: PublicationRegion,
  layout: z.infer<typeof layoutSchema> | undefined,
  fallbackHeight: number
): Box {
  if (layout) return layout
  return {
    x: region.x,
    y: region.y,
    width: region.width,
    height: Math.max(16, Math.min(fallbackHeight, region.height))
  }
}

function fileNameOf(uri: string): string {
  const clean = uri.split('?')[0] ?? uri
  const name = clean.slice(clean.lastIndexOf('/') + 1)
  return name.length > 0 ? name : 'image'
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

function pickString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return undefined
}

/** 日报 / 周报素材默认只认最近一周 */
const DEFAULT_MAX_AGE_DAYS = 7

const DATE_KEYS = ['updatedAt', 'updated_at', 'createdAt', 'created_at', 'publishedAt', 'date']

function ageInDays(iso: string | undefined, now: number): number | null {
  if (!iso) return null
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return null
  return Math.max(0, Math.floor((now - time) / 86_400_000))
}

interface SubmissionImage {
  url: string
  name?: string
  mimeType?: string
  width?: number
  height?: number
  submissionId?: string
  submissionTitle?: string
}

/**
 * 从投稿的 files[] 里挑出可直接插图的图片地址。
 * 模型自己从原始 JSON 里翻 URL 经常失败（字段名不统一、会把附件当图片），
 * 这里统一提取并过滤掉不可渲染的地址。
 */
function extractSubmissionImages(item: unknown): SubmissionImage[] {
  const record = asRecord(item)
  const files = Array.isArray(record['files']) ? record['files'] : []
  const submissionId = pickString(record, ['id', 'submissionId'])
  const submissionTitle = pickString(record, ['title', 'subject', 'name'])
  const images: SubmissionImage[] = []

  for (const file of files) {
    const entry = asRecord(file)
    const url = pickString(entry, ['url', 'src', 'href'])
    if (!url || !isUsableImageUri(url)) continue
    const kind = String(entry['kind'] ?? '').toLowerCase()
    const mimeType = pickString(entry, ['mimeType', 'mime', 'type'])
    const looksLikeImage = kind === 'image' || (mimeType ?? '').toLowerCase().startsWith('image/')
    if (!looksLikeImage) continue
    images.push({
      url,
      name: pickString(entry, ['name', 'filename']),
      mimeType,
      width: typeof entry['width'] === 'number' ? entry['width'] : undefined,
      height: typeof entry['height'] === 'number' ? entry['height'] : undefined,
      submissionId,
      submissionTitle
    })
  }
  return images
}

function appendRefs(project: PublicationProject, refs: SourceReference[]): SourceReference[] {
  const seen = new Set(project.sourceRefs.map((ref) => `${ref.kind}:${ref.sourceId ?? ref.title}`))
  const added: SourceReference[] = []
  for (const ref of refs) {
    const key = `${ref.kind}:${ref.sourceId ?? ref.title}`
    if (seen.has(key)) continue
    seen.add(key)
    added.push(ref)
  }
  return added
}

function createSourceRef(input: z.infer<typeof sourceInputSchema>): SourceReference {
  const kind = normalizeSourceKind(input.kind)
  return {
    id: createId('src'),
    kind,
    title: input.title?.trim() || '未命名来源',
    url: input.url,
    sourceId: input.sourceId,
    excerpt: input.excerpt,
    reliability: reliabilityOf(kind),
    retrievedAt: nowIso()
  }
}

/**
 * 图片地址必须是可渲染的引用。
 * 只放行 http(s) / data:image / file:// 与无协议的本地路径；
 * 其它自定义协议（asset://、svg: 之类）一律拦截——它们在渲染进程里会被 CSP 拒绝，插进去就是空白图。
 */
export function isUsableImageUri(uri: string): boolean {
  const value = uri.trim().toLowerCase()
  if (value.length === 0) return false
  // 协议名至少两个字符，避免把 Windows 盘符（C:\...）当成协议
  if (/^[a-z][a-z0-9+.-]+:/.test(value)) {
    return (
      value.startsWith('http://') ||
      value.startsWith('https://') ||
      value.startsWith('data:image/') ||
      value.startsWith('file://')
    )
  }
  const path = value.split(/[?#]/)[0] ?? ''
  return ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.avif'].some((extension) =>
    path.endsWith(extension)
  )
}

/** 登记图片素材（按 uri 去重）并把引用写入项目 */
function registerImage(
  ctx: ToolContext,
  input: {
    uri: string
    name: string
    asset?: z.infer<typeof assetInputSchema>
    sourceRef?: SourceReference | null
  }
): PublicationAsset {
  const project = ctx.getProject()
  const sourceRef = input.sourceRef ?? null
  const existing = project.assets.find((asset) => asset.uri === input.uri)
  const asset: PublicationAsset = existing ?? {
    id: input.asset?.id ?? createId('asset'),
    type: 'image',
    name: input.name,
    uri: input.uri,
    mimeType: input.asset?.mimeType,
    size: input.asset?.size,
    width: input.asset?.width,
    height: input.asset?.height,
    sourceRef: sourceRef?.id ?? null
  }
  const sourceRefs =
    sourceRef && !project.sourceRefs.some((ref) => ref.id === sourceRef.id)
      ? [...project.sourceRefs, sourceRef]
      : project.sourceRefs
  ctx.commit({
    project: {
      ...project,
      assets: existing ? project.assets : [...project.assets, asset],
      sourceRefs,
      updatedAt: nowIso()
    },
    changed: true
  })
  return asset
}

// ------------------------------------------------------------------ Schemas

const emptyInputSchema = z.object({})

/** 所有版面工具共用的可选页面参数：缺省第一页 */
const pageIdSchema = z.string().min(1).optional()

const layoutSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive()
})

/**
 * 文本样式：与 ElementStyle 对齐，Agent 可以改字体、字距、底色与边框。
 * fontFamily 直接写 CSS 字体族（如 "Noto Serif SC", "SimSun", serif）。
 */
const textStyleSchema = z.object({
  fontFamily: z.string().optional(),
  fontSize: z.number().positive().optional(),
  fontWeight: z.number().optional(),
  letterSpacing: z.number().optional(),
  lineHeight: z.number().positive().optional(),
  /** 文字描边：宽度 px 与颜色 */
  textStrokeWidth: z.number().min(0).max(10).optional(),
  textStrokeColor: z.string().optional(),
  textAlign: z.enum(['left', 'center', 'right', 'justify']).optional(),
  color: z.string().optional(),
  backgroundColor: z.string().optional(),
  borderColor: z.string().optional(),
  borderWidth: z.number().min(0).optional(),
  borderRadius: z.number().min(0).optional(),
  opacity: z.number().min(0).max(1).optional()
})

const imageStyleSchema = z.object({
  objectFit: z.enum(['cover', 'contain', 'fill']).optional(),
  /** 图片在框内的缩放比例（百分比，100 为原始大小，10~500） */
  imageScale: z.number().min(10).max(500).optional(),
  borderColor: z.string().optional(),
  borderWidth: z.number().min(0).optional(),
  borderRadius: z.number().min(0).optional(),
  opacity: z.number().min(0).max(1).optional(),
  backgroundColor: z.string().optional()
})

const sourceInputSchema = z.object({
  // 模型常传 'agent_generated' 之类的不认识的来源类型：统一归一到 manual
  kind: z.string().optional(),
  title: z.string().optional(),
  url: z.string().optional(),
  sourceId: z.string().optional(),
  excerpt: z.string().optional()
})

const SOURCE_KINDS: readonly SourceKind[] = ['submission', 'rag', 'asset', 'manual']

function normalizeSourceKind(kind: string | undefined): SourceKind {
  const value = (kind ?? '').trim().toLowerCase()
  const match = SOURCE_KINDS.find((candidate) => candidate === value)
  if (match) return match
  // 语义相近的别名
  if (value.includes('submission') || value.includes('post')) return 'submission'
  if (value.includes('rag') || value.includes('wiki') || value.includes('knowledge')) return 'rag'
  if (value.includes('asset') || value.includes('image')) return 'asset'
  return 'manual'
}

const assetInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  mimeType: z.string().optional(),
  size: z.number().optional()
})

const elementTypeSchema = z.enum([
  'Text',
  'RichText',
  'Image',
  'Shape',
  'Divider',
  'Group',
  'Caption',
  'PageNumber',
  'DateField',
  'IssueNumber'
])

type PlanKind = 'headline' | 'subhead' | 'body' | 'caption' | 'image' | 'divider'

/** 模型常用的别名 → 我们的条目类型；认不出来的条目直接丢弃而不是整次调用失败 */
const PLAN_KIND_ALIASES: Record<string, PlanKind> = {
  headline: 'headline',
  title: 'headline',
  heading: 'headline',
  header: 'headline',
  h1: 'headline',
  subhead: 'subhead',
  subtitle: 'subhead',
  lead: 'subhead',
  summary: 'subhead',
  intro: 'subhead',
  h2: 'subhead',
  body: 'body',
  text: 'body',
  paragraph: 'body',
  content: 'body',
  p: 'body',
  caption: 'caption',
  note: 'caption',
  footnote: 'caption',
  image: 'image',
  img: 'image',
  photo: 'image',
  picture: 'image',
  figure: 'image',
  divider: 'divider',
  line: 'divider',
  rule: 'divider',
  separator: 'divider'
}

/** 宽松条目：字段名与 kind 都允许别名，由 normalizePlanItem 归一 */
const lenientPlanItemSchema = z.object({
  kind: z.string().optional(),
  type: z.string().optional(),
  role: z.string().optional(),
  content: z.string().optional(),
  text: z.string().optional(),
  uri: z.string().optional(),
  url: z.string().optional(),
  sourceRefId: z.string().optional(),
  objectFit: z.enum(['cover', 'contain', 'fill']).optional(),
  imageScale: z.number().min(10).max(500).optional(),
  fontFamily: z.string().optional(),
  fontSize: z.number().positive().optional(),
  fontWeight: z.number().optional(),
  letterSpacing: z.number().optional(),
  color: z.string().optional(),
  backgroundColor: z.string().optional(),
  borderColor: z.string().optional(),
  borderWidth: z.number().min(0).optional(),
  borderRadius: z.number().min(0).optional(),
  textAlign: z.enum(['left', 'center', 'right', 'justify']).optional()
})

interface PlanItem {
  kind: PlanKind
  content?: string
  uri?: string
  sourceRefId?: string
  objectFit?: 'cover' | 'contain' | 'fill'
  imageScale?: number
  fontFamily?: string
  fontSize?: number
  fontWeight?: number
  letterSpacing?: number
  color?: string
  backgroundColor?: string
  borderColor?: string
  borderWidth?: number
  borderRadius?: number
  textAlign?: 'left' | 'center' | 'right' | 'justify'
}

function normalizePlanItem(raw: z.infer<typeof lenientPlanItemSchema>): PlanItem | null {
  const requested = (raw.kind ?? raw.type ?? raw.role ?? '').trim().toLowerCase()
  const kind = PLAN_KIND_ALIASES[requested]
  if (!kind) return null
  return {
    kind,
    content: raw.content ?? raw.text,
    uri: raw.uri ?? raw.url,
    sourceRefId: raw.sourceRefId,
    objectFit: raw.objectFit,
    imageScale: raw.imageScale,
    fontFamily: raw.fontFamily,
    fontSize: raw.fontSize,
    fontWeight: raw.fontWeight,
    letterSpacing: raw.letterSpacing,
    color: raw.color,
    backgroundColor: raw.backgroundColor,
    borderColor: raw.borderColor,
    borderWidth: raw.borderWidth,
    borderRadius: raw.borderRadius,
    textAlign: raw.textAlign
  }
}

const planSpecSchema = z.object({
  regionId: z.string().min(1),
  type: elementTypeSchema,
  content: z.string().optional(),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  style: textStyleSchema
    .partial()
    .extend({
      objectFit: z.enum(['cover', 'contain', 'fill']).optional(),
      imageScale: z.number().min(10).max(500).optional()
    })
    .optional(),
  sourceRef: z.string().nullable().optional()
})

const visionReportSchema = z.object({
  crowded: z.boolean(),
  whitespaceIssues: z.boolean(),
  imageSizingIssues: z.boolean(),
  headlineProminent: z.boolean(),
  hierarchyIssues: z.boolean(),
  misalignment: z.boolean(),
  textOverflow: z.boolean(),
  duplicatedInfo: z.boolean(),
  notes: z.array(z.string())
})

const VISION_PROMPT = `你正在检查一页出版物的渲染图。请只输出一个 JSON 对象，不要输出其他文字，字段必须完整：
{
  "crowded": boolean,
  "whitespaceIssues": boolean,
  "imageSizingIssues": boolean,
  "headlineProminent": boolean,
  "hierarchyIssues": boolean,
  "misalignment": boolean,
  "textOverflow": boolean,
  "duplicatedInfo": boolean,
  "notes": string[]
}`

function extractJsonObject(text: string): string | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fenced?.[1] ?? text
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  return body.slice(start, end + 1)
}

function parseVisionReport(text: string): z.infer<typeof visionReportSchema> | null {
  const json = extractJsonObject(text)
  if (!json) return null
  try {
    const parsed = visionReportSchema.safeParse(JSON.parse(json))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

// ------------------------------------------------------------- Read tools

const getProjectTool = defineTool({
  name: 'get_project',
  description: '读取项目概览：页数与每页 id / 名称 / 区域与元素数量，以及素材 / 引用数量',
  permission: 'modify_workspace',
  input: emptyInputSchema,
  execute: async (_input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    return {
      ok: true,
      id: project.id,
      title: project.title,
      publicationType: project.publicationType,
      issue: project.issue ?? null,
      status: project.metadata.status,
      pageCount: project.pages.length,
      pages: project.pages.map((page) => ({
        id: page.id,
        name: page.name,
        canvas: page.canvas,
        regions: page.regions.length,
        elements: page.elements.length
      })),
      counts: {
        pages: project.pages.length,
        regions: project.pages.reduce((total, page) => total + page.regions.length, 0),
        elements: project.pages.reduce((total, page) => total + page.elements.length, 0),
        assets: project.assets.length,
        sourceRefs: project.sourceRefs.length
      },
      updatedAt: project.updatedAt
    }
  }
})

const getRegionsTool = defineTool({
  name: 'get_regions',
  description: '读取指定页面的区域列表（可按类型过滤），用于确认 Agent 可写范围',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    type: z.enum(['agent_workspace', 'static', 'program_field', 'human_locked']).optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const page = getPage(ctx.getProject(), input.page_id)
    if (!page) return pageFailure(input.page_id)
    const regions = page.regions.filter(
      (region) => input.type === undefined || region.type === input.type
    )
    return { ok: true, pageId: page.id, regions }
  }
})

const getElementsTool = defineTool({
  name: 'get_elements',
  description: '读取指定页面的元素列表（可按区域 / 类型过滤）',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    regionId: z.string().optional(),
    type: elementTypeSchema.optional(),
    includeHidden: z.boolean().optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const page = getPage(ctx.getProject(), input.page_id)
    if (!page) return pageFailure(input.page_id)
    const elements = page.elements.filter((element) => {
      if (input.regionId !== undefined && element.regionId !== input.regionId) return false
      if (input.type !== undefined && element.type !== input.type) return false
      if (input.includeHidden !== true && !element.visible) return false
      return true
    })
    return { ok: true, pageId: page.id, elements }
  }
})

const getElementTool = defineTool({
  name: 'get_element',
  description: '读取单个元素的完整字段（位置、尺寸、旋转、层级、样式与内容）',
  permission: 'modify_workspace',
  input: z.object({ element_id: z.string().min(1), page_id: pageIdSchema }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const page = getPage(ctx.getProject(), input.page_id)
    if (!page) return pageFailure(input.page_id)
    const element = page.elements.find((item) => item.id === input.element_id)
    if (!element) return failure(`元素 ${input.element_id} 不存在`)
    return { ok: true, pageId: page.id, element }
  }
})

const reorderElementTool = defineTool({
  name: 'reorder_element',
  description: '调整元素层级：置于顶层 / 底层或上移 / 下移一层',
  permission: 'modify_workspace',
  input: z.object({
    element_id: z.string().min(1),
    direction: z.enum(['front', 'back', 'forward', 'backward']),
    page_id: pageIdSchema
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const sorted = [...page.elements].sort((a, b) => a.zIndex - b.zIndex)
    const index = sorted.findIndex((item) => item.id === input.element_id)
    if (index < 0) return failure(`元素 ${input.element_id} 不存在`)

    let targetIndex = index
    if (input.direction === 'front') targetIndex = sorted.length - 1
    else if (input.direction === 'back') targetIndex = 0
    else if (input.direction === 'forward') targetIndex = Math.min(sorted.length - 1, index + 1)
    else targetIndex = Math.max(0, index - 1)
    if (targetIndex === index) return { ok: true, changed: false }

    const reordered = [...sorted]
    const [moved] = reordered.splice(index, 1)
    if (!moved) return { ok: true, changed: false }
    reordered.splice(targetIndex, 0, moved)
    let next = project
    let changed = false
    reordered.forEach((item, order) => {
      if (item.zIndex === order + 1) return
      const result = updateElement(next, item.id, { zIndex: order + 1 }, 'agent_batch', page.id)
      if (result.changed) {
        next = result.project
        changed = true
      }
    })
    if (changed) ctx.commit({ project: next, changed: true })
    return { ok: true, changed }
  }
})

const createRegionTool = defineTool({
  name: 'create_region',
  description: '新建选区（区域）：给定名称、类型与几何位置',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    name: z.string().min(1),
    type: z.enum(['agent_workspace', 'static', 'program_field', 'human_locked']),
    x: z.number(),
    y: z.number(),
    width: z.number().positive(),
    height: z.number().positive(),
    locked: z.boolean().optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const region: PublicationRegion = {
      id: createId('reg'),
      type: input.type,
      name: input.name,
      x: Math.round(input.x),
      y: Math.round(input.y),
      width: Math.round(input.width),
      height: Math.round(input.height),
      locked: input.locked === true
    }
    const blocked = commitOperation(ctx, addRegion(project, region, 'agent', page.id))
    if (blocked) return blocked
    return { ok: true, pageId: page.id, region }
  }
})

const updateRegionTool = defineTool({
  name: 'update_region',
  description: '修改选区：名称、类型、几何位置或锁定状态',
  permission: 'modify_workspace',
  input: z.object({
    region_id: z.string().min(1),
    page_id: pageIdSchema,
    name: z.string().min(1).optional(),
    type: z.enum(['agent_workspace', 'static', 'program_field', 'human_locked']).optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().positive().optional(),
    height: z.number().positive().optional(),
    locked: z.boolean().optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const patch: Partial<Omit<PublicationRegion, 'id'>> = {}
    if (input.name !== undefined) patch.name = input.name
    if (input.type !== undefined) patch.type = input.type
    if (input.x !== undefined) patch.x = Math.round(input.x)
    if (input.y !== undefined) patch.y = Math.round(input.y)
    if (input.width !== undefined) patch.width = Math.round(input.width)
    if (input.height !== undefined) patch.height = Math.round(input.height)
    if (input.locked !== undefined) patch.locked = input.locked
    if (Object.keys(patch).length === 0) return failure('没有需要修改的字段')
    const blocked = commitOperation(
      ctx,
      updateRegion(project, input.region_id, patch, 'agent', page.id)
    )
    if (blocked) return blocked
    return { ok: true }
  }
})

const deleteRegionTool = defineTool({
  name: 'delete_region',
  description: '删除指定选区（需要人工确认）',
  permission: 'modify_workspace',
  requiresApproval: true,
  input: z.object({ region_id: z.string().min(1), page_id: pageIdSchema }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const blocked = commitOperation(ctx, deleteRegion(project, input.region_id, 'agent', page.id))
    if (blocked) return blocked
    return { ok: true }
  }
})

const setPageBackgroundTool = defineTool({
  name: 'set_page_background',
  description:
    '设置或清除页面底图。uri 使用可渲染的 http(s)/data:image/file 地址；clear 为 true 时清除底图',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    uri: z.string().optional(),
    width: z.number().positive().optional(),
    height: z.number().positive().optional(),
    opacity: z.number().min(0).max(1).optional(),
    clear: z.boolean().optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    if (input.clear !== true && (input.uri === undefined || !isUsableImageUri(input.uri))) {
      return failure('底图地址不可渲染，请使用 http(s) / data:image / file 地址')
    }
    const background =
      input.clear === true
        ? undefined
        : {
            id: page.background?.id ?? createId('bg'),
            uri: input.uri as string,
            width: input.width ?? page.background?.width ?? page.canvas.width,
            height: input.height ?? page.background?.height ?? page.canvas.height,
            opacity: input.opacity ?? page.background?.opacity ?? 1
          }
    commitPatch(ctx, (current) => ({
      ...current,
      pages: current.pages.map((item) => (item.id === page.id ? { ...item, background } : item))
    }))
    return { ok: true, cleared: input.clear === true }
  }
})

const setProjectMetaTool = defineTool({
  name: 'set_project_meta',
  description: '修改刊物元数据：标题、期号、出版日期、编辑、发布方',
  permission: 'modify_workspace',
  input: z.object({
    title: z.string().optional(),
    issue: z.string().optional(),
    date: z.string().optional(),
    editor: z.string().optional(),
    publisher: z.string().optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const patch: Record<string, string> = {}
    if (input.title !== undefined) patch['title'] = input.title
    if (input.issue !== undefined) patch['issue'] = input.issue
    if (input.date !== undefined) patch['date'] = input.date
    if (input.editor !== undefined) patch['editor'] = input.editor
    if (input.publisher !== undefined) patch['publisher'] = input.publisher
    if (Object.keys(patch).length === 0) return failure('没有需要修改的字段')
    commitPatch(ctx, (current) => ({
      ...current,
      metadata: { ...current.metadata, ...patch }
    }))
    return { ok: true, metadata: ctx.getProject().metadata }
  }
})

const listFieldTokensTool = defineTool({
  name: 'list_field_tokens',
  description: '列出文本框可用的程序字段变量（日期、星期、农历、生肖、节气、版次等）及示例',
  permission: 'modify_workspace',
  input: emptyInputSchema,
  execute: async (_input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    return { ok: true, tokens: FIELD_TOKENS }
  }
})

const inspectLayoutTool = defineTool({
  name: 'inspect_layout',
  description: '几何巡检：越界、溢出区域、重叠、空区域',
  permission: 'modify_workspace',
  input: z.object({ page_id: pageIdSchema, regionId: z.string().optional() }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const page = getPage(ctx.getProject(), input.page_id)
    if (!page) return pageFailure(input.page_id)
    const canvas: Box = { x: 0, y: 0, width: page.canvas.width, height: page.canvas.height }
    const regionById = new Map(page.regions.map((region) => [region.id, region]))
    const issues: LayoutIssue[] = []

    const elements = page.elements.map((element) => {
      const owner = element.regionId ? regionById.get(element.regionId) : undefined
      const insideCanvas = inside(canvas, element)
      const insideRegion = owner ? inside(owner, element) : true
      if (!insideCanvas) {
        issues.push({
          kind: 'out_of_canvas',
          severity: 'error',
          message: `元素 ${element.id} 超出画布`,
          elementIds: [element.id]
        })
      }
      if (owner && !insideRegion) {
        issues.push({
          kind: 'region_overflow',
          severity: 'warning',
          message: `元素 ${element.id} 超出区域「${owner.name}」`,
          elementIds: [element.id],
          regionIds: [owner.id]
        })
      }
      return {
        id: element.id,
        type: element.type,
        regionId: element.regionId,
        x: element.x,
        y: element.y,
        width: element.width,
        height: element.height,
        rotation: element.rotation,
        zIndex: element.zIndex,
        visible: element.visible,
        locked: element.locked,
        insideCanvas,
        insideRegion
      }
    })

    const stackable = page.elements.filter((element) => element.visible)
    for (let i = 0; i < stackable.length; i += 1) {
      for (let j = i + 1; j < stackable.length; j += 1) {
        const a = stackable[i]
        const b = stackable[j]
        if (a && b && intersects(a, b)) {
          issues.push({
            kind: 'overlap',
            severity: 'info',
            message: `元素 ${a.id} 与 ${b.id} 重叠`,
            elementIds: [a.id, b.id]
          })
        }
      }
    }

    const regions = page.regions
      .filter((region) => input.regionId === undefined || region.id === input.regionId)
      .map((region) => {
        const elementCount = page.elements.filter(
          (element) => element.regionId === region.id
        ).length
        if (elementCount === 0) {
          issues.push({
            kind: 'empty_region',
            severity: 'info',
            message: `区域「${region.name}」为空`,
            regionIds: [region.id]
          })
        }
        return {
          id: region.id,
          name: region.name,
          type: region.type,
          locked: region.locked,
          x: region.x,
          y: region.y,
          width: region.width,
          height: region.height,
          elementCount
        }
      })

    return {
      ok: true,
      pageId: page.id,
      canvas: page.canvas,
      regions,
      elements,
      issues: issues.slice(0, 50),
      issueCount: issues.length
    }
  }
})

// ---------------------------------------------------------- Mutating tools

const regionInputSchema = z.object({
  name: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional()
})

const createPageTool = defineTool({
  name: 'create_page',
  description:
    '新建一页（内容放不下时扩版）。新页只包含未锁定的 agent_workspace 区域：' +
    '默认生成一个覆盖整页（留边距）的工作区；也可以用 copy_regions_from_page_id 复用某页的区域结构（不带元素）。' +
    '复制 / 删除 / 移动 / 重命名页面仍然只能由人工完成。',
  permission: 'modify_workspace',
  input: z.object({
    name: z.string().optional(),
    copy_regions_from_page_id: z.string().min(1).optional(),
    regions: z.array(regionInputSchema).optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const template = project.pages[project.pages.length - 1]
    const canvas = template?.canvas ?? { width: 794, height: 1123, unit: 'px' as const }

    let regions: PublicationRegion[]
    if (input.copy_regions_from_page_id !== undefined) {
      const source = project.pages.find((page) => page.id === input.copy_regions_from_page_id)
      if (!source) return failure(`页面 ${input.copy_regions_from_page_id} 不存在`)
      regions = source.regions
        .filter((region) => region.type === 'agent_workspace' && !region.locked)
        .map((region) => ({ ...structuredClone(region), id: createId('reg') }))
      if (regions.length === 0) {
        return failure(`页面 ${source.name} 没有可复用的 agent_workspace 区域`)
      }
    } else if (input.regions !== undefined && input.regions.length > 0) {
      regions = input.regions.map((region) => ({
        id: createId('reg'),
        type: 'agent_workspace' as const,
        name: region.name ?? 'Agent 工作区',
        x: region.x ?? 0,
        y: region.y ?? 0,
        width: region.width ?? canvas.width,
        height: region.height ?? canvas.height,
        locked: false
      }))
    } else {
      // 默认：整页留 4% 边距的单个工作区
      const margin = Math.round(Math.min(canvas.width, canvas.height) * 0.04)
      regions = [
        {
          id: createId('reg'),
          type: 'agent_workspace',
          name: 'Agent 工作区',
          x: margin,
          y: margin,
          width: Math.max(64, canvas.width - margin * 2),
          height: Math.max(64, canvas.height - margin * 2),
          locked: false
        }
      ]
    }

    const result = addPage(project, { name: input.name, canvas, regions }, 'agent')
    if (!result.changed) return failure(result.reason ?? '新建页面未生效')
    ctx.commit(result)
    const created = result.project.pages[result.project.pages.length - 1]
    return {
      ok: true,
      pageId: created?.id,
      name: created?.name,
      regions: created?.regions.map((region) => ({ id: region.id, name: region.name })) ?? []
    }
  }
})

const createTextTool = defineTool({
  name: 'create_text',
  description:
    '在指定页面的 agent_workspace 区域内新建文本元素。text 支持程序字段变量（如 {YYYY}{MM}{DD}{lunar}{lunarYear}{lunarMonth}{lunarDay}{shengxiao}{jieqi}），可用 list_field_tokens 查询完整列表',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    regionId: z.string().min(1),
    text: z.string(),
    style: textStyleSchema.optional(),
    layout: layoutSchema.optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const region = findRegion(page, input.regionId)
    if (!region) return failure(`区域 ${input.regionId} 不存在`)
    const style: ElementStyle = input.style ?? {}
    const layout = resolveLayout(region, input.layout, textHeight(input.text, style))
    const element: PublicationElement = {
      id: createId('el'),
      type: 'Text',
      x: layout.x,
      y: layout.y,
      width: layout.width,
      height: layout.height,
      rotation: 0,
      zIndex: nextZIndex(page),
      visible: true,
      locked: false,
      content: input.text,
      style,
      regionId: region.id,
      sourceRef: null
    }
    const blocked = commitOperation(ctx, addElement(project, element, 'agent', page.id))
    if (blocked) return blocked
    return { ok: true, pageId: page.id, element }
  }
})

const updateTextTool = defineTool({
  name: 'update_text',
  description: '更新文本内容、样式或位置',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    elementId: z.string().min(1),
    regionId: z.string().min(1).optional(),
    text: z.string().optional(),
    style: textStyleSchema.optional(),
    layout: layoutSchema.optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const element = findElement(page, input.elementId)
    if (!element) return failure(`元素 ${input.elementId} 不存在`)
    const patch: Partial<Omit<PublicationElement, 'id'>> = {}
    if (input.text !== undefined) patch.content = input.text
    if (input.style !== undefined) patch.style = { ...element.style, ...input.style }
    if (input.layout !== undefined) {
      patch.x = input.layout.x
      patch.y = input.layout.y
      patch.width = input.layout.width
      patch.height = input.layout.height
    }
    if (input.regionId !== undefined) {
      // 目标区域必须仍然是 Agent 工作区，避免把元素挪进人工锁定区域
      const target = findRegion(page, input.regionId)
      if (!target) return failure(`区域 ${input.regionId} 不存在`)
      if (target.locked || target.type !== 'agent_workspace') {
        return failure(`区域「${target.name}」不是 Agent 可写工作区`)
      }
      patch.regionId = target.id
    }
    if (Object.keys(patch).length === 0) return failure('没有需要更新的字段')
    const blocked = commitOperation(
      ctx,
      updateElement(project, input.elementId, patch, 'agent', page.id)
    )
    if (blocked) return blocked
    const updated = getPage(ctx.getProject(), page.id)
    return {
      ok: true,
      pageId: page.id,
      elementId: input.elementId,
      element: (updated && findElement(updated, input.elementId)) ?? null
    }
  }
})

const createImageTool = defineTool({
  name: 'create_image',
  description: '在指定页面的 agent_workspace 区域内新建图片元素，并登记素材与来源引用',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    regionId: z.string().min(1),
    uri: z.string().min(1),
    name: z.string().optional(),
    style: imageStyleSchema.optional(),
    layout: layoutSchema.optional(),
    asset: assetInputSchema.optional(),
    source: sourceInputSchema.optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    if (!isUsableImageUri(input.uri)) {
      return failure(
        `图片地址不可用：${input.uri}。只接受 http(s)://、data:image/、file:// 或带图片扩展名的路径；没有素材时改用 create_text + 色块 / 分隔线`
      )
    }
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const region = findRegion(page, input.regionId)
    if (!region) return failure(`区域 ${input.regionId} 不存在`)
    const sourceRef = input.source ? createSourceRef(input.source) : null
    const layout = resolveLayout(region, input.layout, Math.round(region.width * 0.5625))
    const element: PublicationElement = {
      id: createId('el'),
      type: 'Image',
      x: layout.x,
      y: layout.y,
      width: layout.width,
      height: layout.height,
      rotation: 0,
      zIndex: nextZIndex(page),
      visible: true,
      locked: false,
      content: input.uri,
      style: input.style ?? {},
      regionId: region.id,
      sourceRef: sourceRef?.id ?? null
    }
    const blocked = commitOperation(ctx, addElement(project, element, 'agent', page.id))
    if (blocked) return blocked
    const asset = registerImage(ctx, {
      uri: input.uri,
      name: input.name ?? input.asset?.name ?? fileNameOf(input.uri),
      asset: input.asset,
      sourceRef
    })
    return {
      ok: true,
      pageId: page.id,
      element,
      assetId: asset.id,
      sourceRefId: sourceRef?.id ?? null
    }
  }
})

const updateImageTool = defineTool({
  name: 'update_image',
  description: '更新图片 uri、样式或位置，并登记素材与来源引用',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    elementId: z.string().min(1),
    uri: z.string().min(1).optional(),
    name: z.string().optional(),
    style: imageStyleSchema.optional(),
    layout: layoutSchema.optional(),
    asset: assetInputSchema.optional(),
    source: sourceInputSchema.optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    if (input.uri !== undefined && !isUsableImageUri(input.uri)) {
      return failure(
        `图片地址不可用：${input.uri}。只接受 http(s)://、data:image/、file:// 或带图片扩展名的路径`
      )
    }
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const element = findElement(page, input.elementId)
    if (!element) return failure(`元素 ${input.elementId} 不存在`)
    const sourceRef = input.source ? createSourceRef(input.source) : null
    const patch: Partial<Omit<PublicationElement, 'id'>> = {}
    if (input.uri !== undefined) patch.content = input.uri
    if (input.style !== undefined) patch.style = { ...element.style, ...input.style }
    if (input.layout !== undefined) {
      patch.x = input.layout.x
      patch.y = input.layout.y
      patch.width = input.layout.width
      patch.height = input.layout.height
    }
    if (sourceRef) patch.sourceRef = sourceRef.id
    if (Object.keys(patch).length === 0) return failure('没有需要更新的字段')
    const blocked = commitOperation(
      ctx,
      updateElement(project, input.elementId, patch, 'agent', page.id)
    )
    if (blocked) return blocked

    let assetId: string | null = null
    if (input.uri !== undefined || input.asset !== undefined) {
      const uri = input.uri ?? element.content
      assetId = registerImage(ctx, {
        uri,
        name: input.name ?? input.asset?.name ?? fileNameOf(uri),
        asset: input.asset,
        sourceRef
      }).id
    } else if (sourceRef) {
      commitPatch(ctx, (current) => ({
        ...current,
        sourceRefs: [...current.sourceRefs, sourceRef]
      }))
    }
    return {
      ok: true,
      pageId: page.id,
      elementId: input.elementId,
      assetId,
      sourceRefId: sourceRef?.id ?? null
    }
  }
})

const moveElementTool = defineTool({
  name: 'move_element',
  description: '移动元素（编组会带动子元素）',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    elementId: z.string().min(1),
    x: z.number(),
    y: z.number()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const blocked = commitOperation(
      ctx,
      moveElement(project, input.elementId, input.x, input.y, 'agent', page.id)
    )
    if (blocked) return blocked
    return { ok: true, pageId: page.id, elementId: input.elementId, x: input.x, y: input.y }
  }
})

const resizeElementTool = defineTool({
  name: 'resize_element',
  description: '调整元素尺寸',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    elementId: z.string().min(1),
    width: z.number().positive(),
    height: z.number().positive()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const blocked = commitOperation(
      ctx,
      resizeElement(project, input.elementId, input.width, input.height, 'agent', page.id)
    )
    if (blocked) return blocked
    return {
      ok: true,
      pageId: page.id,
      elementId: input.elementId,
      width: input.width,
      height: input.height
    }
  }
})

const rotateElementTool = defineTool({
  name: 'rotate_element',
  description: '旋转元素（角度制）',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    elementId: z.string().min(1),
    rotation: z.number()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const blocked = commitOperation(
      ctx,
      rotateElement(project, input.elementId, input.rotation, 'agent', page.id)
    )
    if (blocked) return blocked
    return { ok: true, pageId: page.id, elementId: input.elementId, rotation: input.rotation }
  }
})

const deleteElementTool = defineTool({
  name: 'delete_element',
  description: '删除元素（高风险，必须人工批准）',
  permission: 'modify_workspace',
  requiresApproval: true,
  input: z.object({
    page_id: pageIdSchema,
    elementId: z.string().min(1),
    reason: z.string().optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const page = getPage(ctx.getProject(), input.page_id)
    if (!page) return pageFailure(input.page_id)
    const element = findElement(page, input.elementId)
    if (!element) return failure(`元素 ${input.elementId} 不存在`)
    const approved = await ctx.requestApproval({
      title: '删除元素',
      message: `确认删除 ${element.type} 元素 ${element.id}？内容：${truncate(element.content, 40)}`
    })
    if (!approved) return failure('approval_denied')
    // 批准期间人工可能已经改动项目，删除前重新读取
    const project = ctx.getProject()
    const current = getPage(project, input.page_id)
    if (!current) return pageFailure(input.page_id)
    const blocked = commitOperation(
      ctx,
      deleteElement(project, input.elementId, 'agent', current.id)
    )
    if (blocked) return blocked
    return { ok: true, pageId: current.id, elementId: input.elementId }
  }
})

const groupElementsTool = defineTool({
  name: 'group_elements',
  description: '把多个元素编组',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    elementIds: z.array(z.string().min(1)).min(2)
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const blocked = commitOperation(ctx, groupElements(project, input.elementIds, 'agent', page.id))
    if (blocked) return blocked
    const wanted = new Set(input.elementIds)
    const updated = getPage(ctx.getProject(), page.id)
    const group = updated?.elements
      .filter((element) => element.type === 'Group')
      .reverse()
      .find((element) => {
        const children = element.children ?? []
        return children.length === wanted.size && children.every((id) => wanted.has(id))
      })
    return {
      ok: true,
      pageId: page.id,
      groupId: group?.id ?? null,
      elementIds: input.elementIds
    }
  }
})

const ungroupElementsTool = defineTool({
  name: 'ungroup_elements',
  description: '解除编组（子元素保留）',
  permission: 'modify_workspace',
  input: z.object({ page_id: pageIdSchema, groupId: z.string().min(1) }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    const page = getPage(project, input.page_id)
    if (!page) return pageFailure(input.page_id)
    const blocked = commitOperation(ctx, ungroupElements(project, input.groupId, 'agent', page.id))
    if (blocked) return blocked
    return { ok: true, pageId: page.id, groupId: input.groupId }
  }
})

// ---------------------------------------------------------- Layout planning

const PLAN_PRESETS: Record<
  PlanKind,
  {
    type: ElementType
    weight: number
    /** 字号取自 typeScale 的哪一档；图片与分隔线没有字号 */
    scale: keyof LayoutHint['typeScale'] | null
    fontWeight?: number
    lineHeight?: number
  }
> = {
  headline: { type: 'Text', weight: 1.4, scale: 'headline', fontWeight: 700, lineHeight: 1.2 },
  subhead: { type: 'Text', weight: 1, scale: 'subhead', fontWeight: 600, lineHeight: 1.3 },
  body: { type: 'Text', weight: 1.8, scale: 'body', fontWeight: 400, lineHeight: 1.5 },
  caption: { type: 'Caption', weight: 0.6, scale: 'caption', fontWeight: 400, lineHeight: 1.4 },
  image: { type: 'Image', weight: 2.4, scale: null },
  divider: { type: 'Divider', weight: 0.15, scale: null }
}

/** 画布最小字号：与 layout-engine 的 text_too_small 检查保持一致 */
function minFontSize(canvasWidth: number): number {
  return Math.max(8, Math.ceil(canvasWidth / MIN_FONT_SIZE_DIVISOR))
}

function planStyleOverrides(item: PlanItem): ElementStyle {
  const style: ElementStyle = {}
  if (item.fontFamily !== undefined) style.fontFamily = item.fontFamily
  if (item.fontWeight !== undefined) style.fontWeight = item.fontWeight
  if (item.letterSpacing !== undefined) style.letterSpacing = item.letterSpacing
  if (item.color !== undefined) style.color = item.color
  if (item.backgroundColor !== undefined) style.backgroundColor = item.backgroundColor
  if (item.borderColor !== undefined) style.borderColor = item.borderColor
  if (item.borderWidth !== undefined) style.borderWidth = item.borderWidth
  if (item.borderRadius !== undefined) style.borderRadius = item.borderRadius
  if (item.textAlign !== undefined) style.textAlign = item.textAlign
  if (item.objectFit !== undefined) style.objectFit = item.objectFit
  if (item.imageScale !== undefined) style.imageScale = item.imageScale
  return style
}

/**
 * 字号按画布宽度与 skill 阶梯推导；模型显式指定的字号不得低于下限，
 * 否则 run_programmatic_check 会报 text_too_small。
 */
function planStyle(item: PlanItem, canvasWidth: number, hint: LayoutHint): ElementStyle {
  const preset = PLAN_PRESETS[item.kind]
  const style: ElementStyle = {}
  if (preset.scale !== null) {
    const derived = Math.max(8, Math.round(canvasWidth / hint.typeScale[preset.scale]))
    style.fontSize =
      item.fontSize === undefined ? derived : Math.max(item.fontSize, minFontSize(canvasWidth))
  }
  if (preset.fontWeight !== undefined) style.fontWeight = preset.fontWeight
  if (preset.lineHeight !== undefined) style.lineHeight = preset.lineHeight
  if (item.kind === 'image') style.objectFit = 'cover'
  return { ...style, ...planStyleOverrides(item) }
}

const createLayoutPlanTool = defineTool({
  name: 'create_layout_plan',
  description:
    '按区域生成结构化版面方案（不修改项目）：字号按画布宽度自动推导，支持多栏，返回元素规格与填充率。' +
    '入参示例：{ "regionId": "reg_1", "columns": 2, "items": [{ "kind": "headline", "content": "标题" }, { "kind": "body", "content": "正文" }] }；' +
    'kind 取值 headline / subhead / body / caption / image / divider（也接受 title、lead、paragraph 等别名）',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    regionId: z.string().min(1),
    items: z.array(lenientPlanItemSchema).optional(),
    specs: z.array(lenientPlanItemSchema).optional(),
    elements: z.array(lenientPlanItemSchema).optional(),
    gap: z.number().min(0).optional(),
    columns: z.number().int().min(1).max(4).optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const page = getPage(ctx.getProject(), input.page_id)
    if (!page) return pageFailure(input.page_id)
    const region = findRegion(page, input.regionId)
    if (!region) return failure(`区域 ${input.regionId} 不存在`)

    const rawItems = input.items ?? input.specs ?? input.elements ?? []
    const items = rawItems.map(normalizePlanItem).filter((item): item is PlanItem => item !== null)
    if (items.length === 0) {
      return failure(
        'items 为空或 kind 无法识别：kind 取值 headline / subhead / body / caption / image / divider'
      )
    }
    const dropped = rawItems.length - items.length

    const hint = ctx.layout ?? DEFAULT_LAYOUT_HINT
    const columns = Math.min(4, Math.max(1, input.columns ?? hint.columns))
    const gap = input.gap ?? Math.max(8, Math.round(region.width * 0.012))
    const gutter = columns > 1 ? Math.round(region.width * 0.03) : 0
    const columnWidth = Math.floor((region.width - gutter * (columns - 1)) / columns)

    // 按权重把条目依次填进各栏：填满一栏的高度预算后再换栏
    const weights = items.map((item) => PLAN_PRESETS[item.kind].weight)
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
    const budgetPerColumn = totalWeight / columns
    const buckets: number[][] = Array.from({ length: columns }, () => [])
    let column = 0
    let used = 0
    items.forEach((_, index) => {
      const weight = weights[index] ?? 0
      if (column < columns - 1 && used > 0 && used + weight / 2 > budgetPerColumn) {
        column += 1
        used = 0
      }
      buckets[column]?.push(index)
      used += weight
    })

    const specs: LayoutSpec[] = []
    let tallest = 0
    buckets.forEach((bucket, columnIndex) => {
      if (bucket.length === 0) return
      const x = region.x + columnIndex * (columnWidth + gutter)
      const available = region.height - gap * (bucket.length - 1)
      const bucketWeight = bucket.reduce((sum, index) => sum + (weights[index] ?? 0), 0)
      let y = region.y
      for (const index of bucket) {
        const item = items[index]
        if (!item) continue
        const preset = PLAN_PRESETS[item.kind]
        const weight = weights[index] ?? 0
        const height =
          available > 0 && bucketWeight > 0
            ? Math.max(16, Math.round((available * weight) / bucketWeight))
            : 24
        specs.push({
          regionId: region.id,
          type: preset.type,
          content: item.kind === 'image' ? (item.uri ?? '') : (item.content ?? ''),
          x,
          y,
          width: columnWidth,
          height,
          style: planStyle(item, page.canvas.width, hint),
          sourceRef: item.sourceRefId ?? null
        })
        y += height + gap
      }
      tallest = Math.max(tallest, y - gap - region.y)
    })

    const covered = specs.reduce((sum, spec) => sum + spec.width * spec.height, 0)
    const regionArea = region.width * region.height
    const overflowing = specs.filter((spec) => !inside(region, spec))
    return {
      ok: true,
      plan: {
        pageId: page.id,
        regionId: region.id,
        region: { x: region.x, y: region.y, width: region.width, height: region.height },
        columns,
        specs,
        droppedItems: dropped,
        totalHeight: tallest,
        fillRatio: regionArea > 0 ? Math.min(1, covered / regionArea) : 0,
        overflow: overflowing.length > 0,
        overflowCount: overflowing.length
      }
    }
  }
})

/** 从 create_layout_plan 的返回值里取出 specs：兼容 plan 与 { ok, plan } 两种形状 */
function extractPlanSpecs(plan: unknown): z.infer<typeof planSpecSchema>[] {
  if (plan === null || typeof plan !== 'object') return []
  const record = plan as Record<string, unknown>
  const nested = record['plan']
  const candidates = [
    record['specs'],
    nested !== null && typeof nested === 'object'
      ? (nested as Record<string, unknown>)['specs']
      : undefined
  ]
  for (const candidate of candidates) {
    const parsed = z.array(planSpecSchema).safeParse(candidate)
    if (parsed.success) return parsed.data
  }
  return []
}

const applyLayoutPlanTool = defineTool({
  name: 'apply_layout_plan',
  description:
    '应用版面方案；任何规格超出所属区域时只能请求人工调整区域，Agent 不得自行改区域。' +
    '入参：{ "specs": [{ "regionId", "type", "x", "y", "width", "height", "style" }] }，' +
    'specs 直接取 create_layout_plan 返回的 plan.specs（整份返回值原样传回也可以）',
  permission: 'modify_workspace',
  input: z.object({
    page_id: pageIdSchema,
    specs: z.array(planSpecSchema).optional(),
    // 模型常把 create_layout_plan 的整个返回值原样传回来（可能是 plan，也可能是 { ok, plan }）
    plan: z.unknown().optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const page = getPage(ctx.getProject(), input.page_id)
    if (!page) return pageFailure(input.page_id)
    const regions = new Map(page.regions.map((region) => [region.id, region]))
    const requested = input.specs ?? extractPlanSpecs(input.plan)
    if (requested.length === 0) {
      return failure('specs 为空：把 create_layout_plan 返回的 plan.specs 原样传入')
    }
    const missing = [...new Set(requested.map((spec) => spec.regionId))].filter(
      (regionId) => !regions.has(regionId)
    )
    if (missing.length > 0) return failure(`区域不存在：${missing.join('、')}`)

    // 字号下限兜底：模型传入过小的字号时抬到画布最小字号，避免 text_too_small
    const minSize = minFontSize(page.canvas.width)
    const clamped = requested.map((spec) =>
      spec.style?.fontSize !== undefined && spec.style.fontSize < minSize
        ? { ...spec, style: { ...spec.style, fontSize: minSize } }
        : spec
    )
    // 拦截假图：图片规格的地址必须可用，否则跳过（返回 skippedImageSpecs 让模型改用色块/分隔线）
    const specs = clamped.filter(
      (spec) => spec.type !== 'Image' || isUsableImageUri(spec.content ?? '')
    )
    const skippedImageSpecs = clamped.length - specs.length
    if (specs.length === 0) {
      return failure('没有可用的规格：图片地址不可用，改用 create_text + 色块 / 分隔线')
    }

    const overflow = specs.filter((spec) => {
      const region = regions.get(spec.regionId)
      return region !== undefined && !inside(region, spec)
    })
    if (overflow.length > 0) {
      // 区域尺寸属于人工权限：先请求批准并等待，Agent 不做任何区域修改
      const approved = await ctx.requestApproval({
        title: '版面超出区域',
        message: `以下 ${overflow.length} 个元素超出所属区域，Agent 不得修改区域尺寸，请人工调整区域后重试：${overflow
          .map((spec) => `${spec.type}@${spec.x},${spec.y},${spec.width}x${spec.height}`)
          .join('；')}`
      })
      return {
        ok: false,
        reason: 'region_overflow',
        requiresRegionResize: true,
        approved,
        overflow: overflow.length
      }
    }

    const created: string[] = []
    for (const spec of specs) {
      const current = ctx.getProject()
      const currentPage = getPage(current, page.id)
      if (!currentPage) return { ...pageFailure(page.id), created }
      const element: PublicationElement = {
        id: createId('el'),
        type: spec.type,
        x: spec.x,
        y: spec.y,
        width: spec.width,
        height: spec.height,
        rotation: 0,
        zIndex: nextZIndex(currentPage),
        visible: true,
        locked: false,
        content: spec.content ?? '',
        style: spec.style ?? {},
        regionId: spec.regionId,
        sourceRef: spec.sourceRef ?? null
      }
      const blocked = commitOperation(
        ctx,
        addElement(current, element, 'agent_batch', currentPage.id)
      )
      if (blocked) return { ...blocked, created }
      created.push(element.id)
    }
    return { ok: true, pageId: page.id, created, skippedImageSpecs }
  }
})

// ------------------------------------------------------- Render / check tools

const renderPageTool = defineTool({
  name: 'render_page',
  description: '把当前项目渲染为 PNG / PDF（PNG 可指定页面，PDF 为全部页）',
  permission: 'render',
  input: z.object({
    page_id: pageIdSchema,
    format: z.enum(['png', 'pdf']).default('png')
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    if (input.page_id !== undefined && !getPage(project, input.page_id)) {
      return pageFailure(input.page_id)
    }
    const rendered = await ctx.render.render(project, input.format, ctx.outDir, input.page_id)
    return { ok: true, format: input.format, pageId: input.page_id ?? null, ...rendered }
  }
})

const runProgrammaticCheckTool = defineTool({
  name: 'run_programmatic_check',
  description: '运行程序化检查（溢出、重叠、缺图等），覆盖项目里的每一页',
  permission: 'run_check',
  input: emptyInputSchema,
  execute: async (_input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    return { ok: true, checks: ctx.checks.run(ctx.getProject()) }
  }
})

const runVisualCheckTool = defineTool({
  name: 'run_visual_check',
  description: '渲染指定页面的 PNG 并调用视觉模型检查版面观感',
  permission: 'run_check',
  input: z.object({ page_id: pageIdSchema, focus: z.string().optional() }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const project = ctx.getProject()
    if (input.page_id !== undefined && !getPage(project, input.page_id)) {
      return pageFailure(input.page_id)
    }

    // 宿主提供压缩渲染时优先使用：整页大图直接塞给模型容易被拒
    let filePath: string
    let width: number
    let height: number
    let dataUrl: string
    if (ctx.render.renderForVision) {
      const image = await ctx.render.renderForVision(project, ctx.outDir, input.page_id)
      filePath = image.filePath
      width = image.width
      height = image.height
      dataUrl = image.dataUrl
    } else {
      const rendered = await ctx.render.render(project, 'png', ctx.outDir, input.page_id)
      const bytes = await readFile(rendered.filePath)
      filePath = rendered.filePath
      width = rendered.width
      height = rendered.height
      dataUrl = `data:image/png;base64,${bytes.toString('base64')}`
    }

    ctx.emit({
      kind: 'model',
      title: '视觉检查',
      detail: `渲染 ${filePath}（${width}x${height}）`,
      status: 'running',
      raw: { filePath, width, height }
    })

    const ask = async (extra?: string): Promise<string> => {
      const prompt = input.focus ? `${VISION_PROMPT}\n重点关注：${input.focus}` : VISION_PROMPT
      const result = await ctx.provider.vision({
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: extra ? `${prompt}\n${extra}` : prompt },
              { type: 'image_url', imageUrl: { url: dataUrl, detail: 'high' } }
            ]
          }
        ],
        // 视觉检查必须给足输出预算，否则结构化 JSON 会被截断
        maxTokens: 2000
      })
      return result.value
    }

    let raw: string
    try {
      raw = await ask()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      ctx.emit({
        kind: 'error',
        title: '视觉检查调用失败',
        detail: message,
        status: 'failed'
      })
      return { ok: false, reason: 'vision_call_failed', detail: message }
    }

    let report = parseVisionReport(raw)
    if (!report) {
      // 第一次没给出合法 JSON：明确要求重试一次
      try {
        raw = await ask('上一次输出不是合法 JSON，请只输出上面要求的 JSON 对象，不要任何解释。')
        report = parseVisionReport(raw)
      } catch {
        // 保留第一次的原始输出用于排查
      }
    }

    if (!report) {
      ctx.emit({
        kind: 'error',
        title: '视觉检查结果无法解析',
        detail: truncate(raw, 200),
        status: 'failed',
        raw
      })
      return { ok: false, reason: 'vision_report_invalid', raw: truncate(raw, 500) }
    }
    ctx.emit({
      kind: 'model',
      title: '视觉检查完成',
      detail: report.notes.join('；'),
      status: 'done',
      raw: report
    })
    return {
      ok: true,
      pageId: input.page_id ?? null,
      filePath,
      width,
      height,
      report
    }
  }
})

// --------------------------------------------------------------- Site tools

const searchSubmissionsTool = defineTool({
  name: 'search_submissions',
  description:
    '检索投稿（潜在不可信来源，引用必须标记 unverified）。默认只返回最近 max_age_days 天内的投稿；返回的 images 是可直接用于 create_image / create_layout_plan 的配图地址',
  permission: 'read_submission',
  input: z.object({
    q: z.string().optional(),
    status: z.string().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().max(50).optional(),
    /** 素材新鲜度上限（天），默认 7；超期投稿会被过滤 */
    max_age_days: z.number().int().positive().max(365).optional(),
    /** 需要引用历史投稿时显式开启 */
    include_stale: z.boolean().optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    if (!ctx.site) return failure('站点未连接')

    const maxAgeDays = input.max_age_days ?? DEFAULT_MAX_AGE_DAYS
    const includeStale = input.include_stale === true
    const now = Date.now()
    const result = await ctx.site.searchSubmissions({
      q: input.q,
      status: input.status,
      from:
        input.from ??
        (includeStale
          ? undefined
          : new Date(now - maxAgeDays * 86_400_000).toISOString().slice(0, 10)),
      to: input.to,
      page: input.page,
      limit: input.limit
    })

    const annotated = result.items.map((item) => {
      const record = asRecord(item)
      const date = pickString(record, DATE_KEYS)
      const ageDays = ageInDays(date, now)
      // 没有时间戳的投稿无法证明新鲜度，按陈旧处理
      const stale = ageDays === null || ageDays > maxAgeDays
      return { item, record, date, ageDays, stale }
    })
    const usable = includeStale ? annotated : annotated.filter((entry) => !entry.stale)
    const staleExcluded = annotated.length - usable.length

    const refs = usable.map((entry) =>
      createSourceRef({
        kind: 'submission',
        title: pickString(entry.record, ['title', 'subject', 'name']) ?? '未命名投稿',
        url: pickString(entry.record, ['url', 'link', 'sourceUrl']),
        sourceId: pickString(entry.record, ['id', 'submissionId', 'sourceId']),
        excerpt: truncate(
          pickString(entry.record, ['excerpt', 'summary', 'content']) ?? '',
          200
        )
      })
    )
    const images = usable.flatMap((entry) => extractSubmissionImages(entry.item))
    let added: SourceReference[] = []
    commitPatch(ctx, (project) => {
      added = appendRefs(project, refs)
      return { ...project, sourceRefs: [...project.sourceRefs, ...added] }
    })
    return {
      ok: true,
      total: result.total,
      maxAgeDays,
      staleExcluded,
      items: usable.map((entry) => ({
        ...entry.record,
        ageDays: entry.ageDays,
        stale: entry.stale
      })),
      images,
      sourceRefs: added,
      notice:
        staleExcluded > 0
          ? `已按最近 ${maxAgeDays} 天过滤，排除 ${staleExcluded} 条陈旧投稿；需要历史素材时显式传 include_stale`
          : undefined
    }
  }
})

const retrieveRagTool = defineTool({
  name: 'retrieve_rag',
  description:
    '检索知识库 / wiki（已核验来源，引用标记 verified）。知识库内容没有发布时间，只能作为背景资料，不得当作当日 / 本周新闻素材直接写入正文',
  permission: 'read_rag',
  input: z.object({
    query: z.string().min(1),
    topK: z.number().int().positive().max(20).optional()
  }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    if (!ctx.site) return failure('站点未连接')
    const hits = await ctx.site.retrieveRag(input.query, input.topK)
    const refs = hits.map((hit) =>
      createSourceRef({
        kind: 'rag',
        title: hit.title,
        url: hit.sourceUrl,
        sourceId: hit.sourceId,
        excerpt: truncate(hit.content, 200)
      })
    )
    let added: SourceReference[] = []
    commitPatch(ctx, (project) => {
      added = appendRefs(project, refs)
      return { ...project, sourceRefs: [...project.sourceRefs, ...added] }
    })
    return {
      ok: true,
      hits,
      sourceRefs: added,
      usage: 'background_only',
      notice: '知识库 / wiki 内容没有发布时间，只能作为背景资料或名词解释，不得当作当日 / 本周新闻素材写入正文'
    }
  }
})

const searchAssetsTool = defineTool({
  name: 'search_assets',
  description: '检索素材库图片',
  permission: 'read_asset',
  input: z.object({ query: z.string().min(1) }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    if (!ctx.site) return failure('站点未连接')
    const assets = await ctx.site.searchAssets(input.query)
    const refs = assets.map((asset) =>
      createSourceRef({
        kind: 'asset',
        title: asset.name,
        url: asset.uri,
        sourceId: asset.id
      })
    )
    let added: SourceReference[] = []
    commitPatch(ctx, (project) => {
      added = appendRefs(project, refs)
      return { ...project, sourceRefs: [...project.sourceRefs, ...added] }
    })
    return { ok: true, assets, sourceRefs: added }
  }
})

// ------------------------------------------------------- HITL / state tools

const requestHumanApprovalTool = defineTool({
  name: 'request_human_approval',
  description: '请求人工批准（区域调整、发布等 Agent 无权自行执行的动作）',
  permission: 'request_publish',
  requiresApproval: true,
  input: z.object({ title: z.string().min(1), message: z.string().min(1) }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    const approved = await ctx.requestApproval({ title: input.title, message: input.message })
    return { approved }
  }
})

const pauseAgentTool = defineTool({
  name: 'pause_agent',
  description: '请求暂停（状态机由 runtime 负责）',
  permission: 'modify_workspace',
  input: z.object({ reason: z.string().optional() }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    ctx.emit({ kind: 'state', title: 'Agent 请求暂停', detail: input.reason, status: 'pending' })
    return { ok: true }
  }
})

const resumeAgentTool = defineTool({
  name: 'resume_agent',
  description: '请求恢复（状态机由 runtime 负责，恢复时必须重读项目状态）',
  permission: 'modify_workspace',
  input: z.object({ reason: z.string().optional() }),
  execute: async (input, ctx) => {
    if (ctx.shouldStop()) return STOPPED
    ctx.emit({ kind: 'state', title: 'Agent 请求恢复', detail: input.reason, status: 'pending' })
    return { ok: true }
  }
})

/** REQUIRE 十三：每个工具名都必须有实现 */
export const AGENT_TOOLS: AgentToolDefinition[] = [
  getProjectTool,
  getRegionsTool,
  getElementsTool,
  getElementTool,
  createPageTool,
  createTextTool,
  updateTextTool,
  createImageTool,
  updateImageTool,
  moveElementTool,
  resizeElementTool,
  rotateElementTool,
  deleteElementTool,
  groupElementsTool,
  ungroupElementsTool,
  reorderElementTool,
  createRegionTool,
  updateRegionTool,
  deleteRegionTool,
  setPageBackgroundTool,
  setProjectMetaTool,
  listFieldTokensTool,
  createLayoutPlanTool,
  applyLayoutPlanTool,
  inspectLayoutTool,
  renderPageTool,
  runProgrammaticCheckTool,
  runVisualCheckTool,
  searchSubmissionsTool,
  retrieveRagTool,
  searchAssetsTool,
  requestHumanApprovalTool,
  pauseAgentTool,
  resumeAgentTool
]
