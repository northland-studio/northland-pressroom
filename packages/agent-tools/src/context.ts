import type { AgentBudget } from '@pressroom/agent-core'
import type { ModelProvider } from '@pressroom/model-provider'
import type {
  CheckResult,
  OperationResult,
  PublicationProject
} from '@pressroom/publication-schema'

/**
 * Agent Tool 执行上下文。
 *
 * checks / render 以结构化接口注入，本包不依赖 layout-engine / render-engine，
 * 因此可以在纯内存环境下单测。
 */

/** 站点桥接：Agent 只能通过它读取投稿 / 知识库 / 素材库 */
export interface SiteBridge {
  searchSubmissions(query: {
    q?: string
    status?: string
    from?: string
    to?: string
    page?: number
    limit?: number
  }): Promise<{ items: unknown[]; total: number }>
  retrieveRag(
    query: string,
    topK?: number
  ): Promise<
    Array<{
      title: string
      content: string
      sourceUrl: string
      score: number
      headingPath: string[]
      sourceId: string
    }>
  >
  searchAssets(
    query: string
  ): Promise<Array<{ id: string; name: string; uri: string; width?: number; height?: number }>>
}

/** 程序化检查（layout-engine 的 checks.run 满足该结构） */
export interface ProgrammaticChecker {
  run(project: PublicationProject): CheckResult[]
}

export interface RenderedDocument {
  html: string
  width: number
  height: number
}

export interface RenderedFile {
  filePath: string
  width: number
  height: number
  bytes: number
}

/** 视觉检查用的渲染结果：宿主负责压缩，避免整页大图超出模型限制 */
export interface VisionImage {
  dataUrl: string
  width: number
  height: number
  filePath: string
}

/** 渲染能力（render-engine 的 buildDocument / render 满足该结构） */
export interface DocumentRenderer {
  /** 允许异步：宿主可能需要先把本地图片内联成 data URL；pageId 缺省渲染第一页 */
  buildDocument(
    project: PublicationProject,
    pageId?: string
  ): RenderedDocument | Promise<RenderedDocument>
  /** pageId 缺省：png 渲染第一页，pdf 渲染全部页 */
  render(
    project: PublicationProject,
    format: 'png' | 'pdf',
    outDir: string,
    pageId?: string
  ): Promise<RenderedFile>
  /** 可选：渲染并压缩成 data URL；缺省时工具自己读原图 */
  renderForVision?(
    project: PublicationProject,
    outDir: string,
    pageId?: string
  ): Promise<VisionImage>
}

export type ToolEventKind = 'step' | 'tool' | 'model' | 'error' | 'approval' | 'state'

export type ToolEventStatus = 'pending' | 'running' | 'done' | 'skipped' | 'failed'

export interface ToolEvent {
  kind: ToolEventKind
  title: string
  detail?: string
  status?: ToolEventStatus
  raw?: unknown
}

export interface ApprovalRequest {
  title: string
  message: string
}

/**
 * 版式提示：由排版 skill 提供，工具据此推导字号与栏数。
 * 字号 = 画布宽度 ÷ 系数，系数越小字号越大。
 */
export interface LayoutHint {
  typeScale: {
    headline: number
    subhead: number
    body: number
    caption: number
  }
  /** 默认栏数 */
  columns: number
}

/** 未启用任何排版 skill 时的兜底：正文约为画布宽度的 1/62 */
export const DEFAULT_LAYOUT_HINT: LayoutHint = {
  typeScale: { headline: 20, subhead: 38, body: 62, caption: 78 },
  columns: 1
}

/** 字号下限系数：与 layout-engine 的 text_too_small 检查保持一致 */
export const MIN_FONT_SIZE_DIVISOR = 80

export interface ToolContext {
  /** 权威项目状态；每次都重新读取，禁止缓存 */
  getProject(): PublicationProject
  /** 把操作结果应用到权威项目（history 由 operations 层记录） */
  commit(result: OperationResult): void
  checks: ProgrammaticChecker
  render: DocumentRenderer
  provider: ModelProvider
  site: SiteBridge | null
  requestApproval(request: ApprovalRequest): Promise<boolean>
  emit(event: ToolEvent): void
  budget: AgentBudget
  /** 为 true 时 Agent 不得再发起新的 Tool Call */
  shouldStop(): boolean
  outDir: string
  /** 排版 skill 提供的版式提示；缺省时工具使用 DEFAULT_LAYOUT_HINT */
  layout?: LayoutHint
}
