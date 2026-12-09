/**
 * Publication Project 核心模型。
 *
 * 出版物是结构化数据，PNG/PDF 只是输出格式。
 * 元素坐标单位与 canvas.unit 一致（第一版固定 px）。
 */

export type RegionType = 'agent_workspace' | 'static' | 'program_field' | 'human_locked'

export type ElementType =
  | 'Text'
  | 'RichText'
  | 'Image'
  | 'Shape'
  | 'Divider'
  | 'Group'
  | 'Caption'
  | 'PageNumber'
  | 'DateField'
  | 'IssueNumber'

export type AgentStatus =
  | 'idle'
  | 'planning'
  | 'running'
  | 'waiting_human'
  | 'paused'
  | 'resuming'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type PublicationStatus = 'draft' | 'review' | 'approved' | 'published' | 'unpublished'

export type HistorySource = 'manual' | 'agent' | 'agent_batch'

export type CheckSeverity = 'error' | 'warning' | 'info'

export type CheckSource = 'programmatic' | 'vision'

export type SourceKind = 'submission' | 'rag' | 'asset' | 'manual'

/** 投稿默认不可信，必须显式标注 */
export type SourceReliability = 'unverified' | 'verified'

export interface Canvas {
  width: number
  height: number
  unit: 'px' | 'mm'
  dpi?: number
}

export interface BackgroundAsset {
  id: string
  uri: string
  width: number
  height: number
  opacity?: number
}

export interface PublicationRegion {
  id: string
  type: RegionType
  name: string
  x: number
  y: number
  width: number
  height: number
  locked: boolean
}

export interface ElementStyle {
  fontFamily?: string
  fontSize?: number
  fontWeight?: number
  lineHeight?: number
  letterSpacing?: number
  /** 文字描边颜色与宽度（-webkit-text-stroke） */
  textStrokeColor?: string
  textStrokeWidth?: number
  textAlign?: 'left' | 'center' | 'right' | 'justify'
  color?: string
  backgroundColor?: string
  borderColor?: string
  borderWidth?: number
  borderRadius?: number
  opacity?: number
  objectFit?: 'cover' | 'contain' | 'fill'
  /** 图片在框内的缩放比例（百分比，100 为原始大小）；配合 objectFit 使用 */
  imageScale?: number
}

export interface PublicationElement {
  id: string
  type: ElementType
  x: number
  y: number
  width: number
  height: number
  rotation: number
  zIndex: number
  visible: boolean
  locked: boolean
  content: string
  style: ElementStyle
  regionId: string | null
  sourceRef: string | null
  /** Group 专用：子元素 id */
  children?: string[]
}

export interface PublicationAsset {
  id: string
  type: 'image' | 'file'
  name: string
  uri: string
  mimeType?: string
  size?: number
  width?: number
  height?: number
  sourceRef?: string | null
}

export interface SourceReference {
  id: string
  kind: SourceKind
  title: string
  url?: string
  sourceId?: string
  excerpt?: string
  reliability: SourceReliability
  retrievedAt: string
}

export interface PublicationMetadata {
  publicationType: string
  title: string
  issue?: string
  date?: string
  author?: string
  editor?: string
  publisher?: string
  status: PublicationStatus
  version: number
  /** 站点侧已发布记录的 id（xuanjian.top posts.id），用于重发/下架 */
  publishedPostId?: number
  publishedAt?: string
  publishedImageUrl?: string
  createdAt: string
  updatedAt: string
}

export interface AgentState {
  status: AgentStatus
  runId?: string
  currentStep?: string
  plan?: string[]
  updatedAt: string
}

export interface ProjectSnapshot {
  /** 快照所属页面 */
  pageId: string
  elements: PublicationElement[]
  regions: PublicationRegion[]
  /**
   * 页面结构变更（新增 / 复制 / 删除 / 移动 / 重命名）时记录整份页面列表，
   * undo / redo 直接恢复页面结构；元素与区域类变更不写该字段。
   */
  pages?: PublicationPage[]
}

export interface HistoryEntry {
  id: string
  at: string
  source: HistorySource
  label: string
  /** 变更前后的快照（用于 undo/redo 与版本对比） */
  before: ProjectSnapshot
  after: ProjectSnapshot
}

export interface ProjectHistory {
  entries: HistoryEntry[]
  /** 指向最后一次已应用的条目；-1 表示初始状态 */
  cursor: number
}

export interface CheckResult {
  id: string
  kind: string
  severity: CheckSeverity
  source: CheckSource
  message: string
  /** 结果所属页面；项目级检查（如 missing_metadata）不带 */
  pageId?: string
  elementIds?: string[]
  regionIds?: string[]
  createdAt: string
}

/** 单个版面：画布、底图、区域与元素都挂在页面上 */
export interface PublicationPage {
  id: string
  name: string
  canvas: Canvas
  background?: BackgroundAsset
  regions: PublicationRegion[]
  elements: PublicationElement[]
}

export interface PublicationProject {
  id: string
  publicationType: string
  title: string
  issue?: string
  pages: PublicationPage[]
  assets: PublicationAsset[]
  metadata: PublicationMetadata
  sourceRefs: SourceReference[]
  agentState: AgentState
  history: ProjectHistory
  checks: CheckResult[]
  createdAt: string
  updatedAt: string
}
