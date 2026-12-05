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
}
