import { z } from 'zod'

export const regionTypeSchema = z.enum([
  'agent_workspace',
  'static',
  'program_field',
  'human_locked'
])

export const elementTypeSchema = z.enum([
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

export const agentStatusSchema = z.enum([
  'idle',
  'planning',
  'running',
  'waiting_human',
  'paused',
  'resuming',
  'completed',
  'failed',
  'cancelled'
])

export const publicationStatusSchema = z.enum([
  'draft',
  'review',
  'approved',
  'published',
  'unpublished'
])

export const historySourceSchema = z.enum(['manual', 'agent', 'agent_batch'])
export const checkSeveritySchema = z.enum(['error', 'warning', 'info'])
export const checkSourceSchema = z.enum(['programmatic', 'vision'])
export const sourceKindSchema = z.enum(['submission', 'rag', 'asset', 'manual'])
export const sourceReliabilitySchema = z.enum(['unverified', 'verified'])

export const canvasSchema = z.object({
  width: z.number().positive(),
  height: z.number().positive(),
  unit: z.enum(['px', 'mm']),
  dpi: z.number().positive().optional()
})

export const backgroundAssetSchema = z.object({
  id: z.string().min(1),
  uri: z.string().min(1),
  width: z.number().positive(),
  height: z.number().positive(),
  opacity: z.number().min(0).max(1).optional()
})

export const regionSchema = z.object({
  id: z.string().min(1),
  type: regionTypeSchema,
  name: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  locked: z.boolean()
})

/**
 * 读取时容忍非法正数：直接丢弃该字段，而不是让整份项目无法打开。
 * 历史快照里出现 fontSize: 0 之类的问题不应该毁掉整个 .xpress。
 */
const positiveOrDrop = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined

export const elementStyleSchema = z.object({
  fontFamily: z.string().optional(),
  fontSize: z.preprocess(positiveOrDrop, z.number().positive().optional()),
  fontWeight: z.number().optional(),
  lineHeight: z.preprocess(positiveOrDrop, z.number().positive().optional()),
  letterSpacing: z.number().optional(),
  textStrokeColor: z.string().optional(),
  textStrokeWidth: z.number().min(0).max(10).optional(),
  textAlign: z.enum(['left', 'center', 'right', 'justify']).optional(),
  color: z.string().optional(),
  backgroundColor: z.string().optional(),
  borderColor: z.string().optional(),
  borderWidth: z.number().min(0).optional(),
  borderRadius: z.number().min(0).optional(),
  opacity: z.number().min(0).max(1).optional(),
  objectFit: z.enum(['cover', 'contain', 'fill']).optional(),
  imageScale: z.number().min(10).max(500).optional()
})

export const elementSchema = z.object({
  id: z.string().min(1),
  type: elementTypeSchema,
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  rotation: z.number(),
  zIndex: z.number().int(),
  visible: z.boolean(),
  locked: z.boolean(),
  content: z.string(),
  style: elementStyleSchema,
  regionId: z.string().nullable(),
  sourceRef: z.string().nullable(),
  children: z.array(z.string()).optional()
})

export const assetSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['image', 'file']),
  name: z.string(),
  uri: z.string().min(1),
  mimeType: z.string().optional(),
  size: z.number().min(0).optional(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  sourceRef: z.string().nullable().optional()
})

export const sourceReferenceSchema = z.object({
  id: z.string().min(1),
  kind: sourceKindSchema,
  title: z.string(),
  url: z.string().optional(),
  sourceId: z.string().optional(),
  excerpt: z.string().optional(),
  reliability: sourceReliabilitySchema,
  retrievedAt: z.string()
})

export const metadataSchema = z.object({
  publicationType: z.string().min(1),
  title: z.string(),
  issue: z.string().optional(),
  date: z.string().optional(),
  author: z.string().optional(),
  editor: z.string().optional(),
  publisher: z.string().optional(),
  status: publicationStatusSchema,
  version: z.number().int().min(1),
  publishedPostId: z.number().int().positive().optional(),
  publishedAt: z.string().optional(),
  publishedImageUrl: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string()
})

export const agentStateSchema = z.object({
  status: agentStatusSchema,
  runId: z.string().optional(),
  currentStep: z.string().optional(),
  plan: z.array(z.string()).optional(),
  updatedAt: z.string()
})

export const publicationPageSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  canvas: canvasSchema,
  background: backgroundAssetSchema.optional(),
  regions: z.array(regionSchema),
  elements: z.array(elementSchema)
})

export const projectSnapshotSchema = z.object({
  pageId: z.string().min(1),
  elements: z.array(elementSchema),
  regions: z.array(regionSchema),
  pages: z.array(publicationPageSchema).optional()
})

export const historyEntrySchema = z.object({
  id: z.string().min(1),
  at: z.string(),
  source: historySourceSchema,
  label: z.string(),
  before: projectSnapshotSchema,
  after: projectSnapshotSchema
})

export const projectHistorySchema = z.object({
  entries: z.array(historyEntrySchema),
  cursor: z.number().int().min(-1)
})

export const checkResultSchema = z.object({
  id: z.string().min(1),
  kind: z.string(),
  severity: checkSeveritySchema,
  source: checkSourceSchema,
  message: z.string(),
  pageId: z.string().min(1).optional(),
  elementIds: z.array(z.string()).optional(),
  regionIds: z.array(z.string()).optional(),
  createdAt: z.string()
})

export const publicationProjectSchema = z.object({
  id: z.string().min(1),
  publicationType: z.string().min(1),
  title: z.string(),
  issue: z.string().optional(),
  pages: z.array(publicationPageSchema).min(1),
  assets: z.array(assetSchema),
  metadata: metadataSchema,
  sourceRefs: z.array(sourceReferenceSchema),
  agentState: agentStateSchema,
  history: projectHistorySchema,
  checks: z.array(checkResultSchema),
  createdAt: z.string(),
  updatedAt: z.string()
})

/** .xpress 文件外层封装（version 2：多页） */
export const xpressFileSchema = z.object({
  format: z.literal('northland-pressroom/xpress'),
  version: z.literal(2),
  savedAt: z.string(),
  project: publicationProjectSchema
})

// ------------------------------------------------------------ version 1 兼容

const legacySnapshotSchema = z.object({
  elements: z.array(elementSchema),
  regions: z.array(regionSchema)
})

const legacyHistoryEntrySchema = z.object({
  id: z.string().min(1),
  at: z.string(),
  source: historySourceSchema,
  label: z.string(),
  before: legacySnapshotSchema,
  after: legacySnapshotSchema
})

const legacyHistorySchema = z.object({
  entries: z.array(legacyHistoryEntrySchema),
  cursor: z.number().int().min(-1)
})

/** version 1 的单页项目：画布 / 底图 / 区域 / 元素都在顶层 */
export const legacyPublicationProjectSchema = z.object({
  id: z.string().min(1),
  publicationType: z.string().min(1),
  title: z.string(),
  issue: z.string().optional(),
  canvas: canvasSchema,
  background: backgroundAssetSchema.optional(),
  regions: z.array(regionSchema),
  elements: z.array(elementSchema),
  assets: z.array(assetSchema),
  metadata: metadataSchema,
  sourceRefs: z.array(sourceReferenceSchema),
  agentState: agentStateSchema,
  history: legacyHistorySchema,
  checks: z.array(checkResultSchema),
  createdAt: z.string(),
  updatedAt: z.string()
})

/** .xpress 文件外层封装（version 1：单页，解析时迁移） */
export const legacyXpressFileSchema = z.object({
  format: z.literal('northland-pressroom/xpress'),
  version: z.literal(1),
  savedAt: z.string(),
  project: legacyPublicationProjectSchema
})

export type LegacyPublicationProject = z.infer<typeof legacyPublicationProjectSchema>
