import type { CheckResult, PublicationProject } from '@pressroom/publication-schema'
import type { AgentSkill } from '@pressroom/agent-core'
import type {
  MemberStatus,
  RagResult,
  SiteUser,
  SubmissionPage,
  SubmissionQuery
} from '@pressroom/site-xuanjian'
import type { AppSettings } from './settings'

export interface ProviderConfig {
  provider: string
  textModel: string
  visionModel: string
  hasApiKey: boolean
}

/** 站点会话概况（不含任何令牌） */
export interface SiteSessionInfo {
  loggedIn: boolean
  scope?: string
  expiresAt?: number
}

export interface ImportedImage {
  uri: string
  width: number
  height: number
  name: string
}

export interface ProjectFile {
  filePath: string
  project: PublicationProject
}

export interface AgentTimelineEvent {
  id: string
  at: string
  kind: 'step' | 'tool' | 'model' | 'error' | 'approval' | 'state'
  title: string
  detail?: string
  status?: 'pending' | 'running' | 'done' | 'skipped' | 'failed'
  /** Debug Mode 使用的原始数据 */
  raw?: unknown
}

export interface ApprovalRequest {
  id: string
  title: string
  message: string
  createdAt: string
}

/** preload 通过 contextBridge 暴露给 Renderer 的唯一入口 */
export interface PressroomApi {
  project: {
    create(input: {
      publicationType: string
      title: string
      issue?: string
      canvas?: { width: number; height: number; unit: 'px' | 'mm'; dpi?: number }
    }): Promise<ProjectFile | null>
    open(): Promise<ProjectFile | null>
    openPath(filePath: string): Promise<ProjectFile>
    save(project: PublicationProject, filePath?: string): Promise<ProjectFile | null>
    importBackground(
      filePath: string | null
    ): Promise<{ uri: string; width: number; height: number; name: string } | null>
    /** Office 式插入：弹文件选择框，复制进项目 .assets */
    insertImages(filePath: string | null): Promise<ImportedImage[] | null>
    /** 拖拽文件到画布时导入 */
    importImagePaths(filePath: string | null, sources: string[]): Promise<ImportedImage[]>
    /** Ctrl+V 粘贴剪贴板图片 */
    pasteImage(filePath: string | null): Promise<ImportedImage | null>
    /** 导出全部页：每页一个 PNG，写入用户选择的目录 */
    exportPng(project: PublicationProject): Promise<{ filePaths: string[] } | null>
    /** 导出一份多页 PDF */
    exportPdf(project: PublicationProject): Promise<{ filePath: string } | null>
    /** 预览单页（缺省第一页） */
    previewHtml(
      project: PublicationProject,
      pageId?: string
    ): Promise<{ html: string; width: number; height: number }>
    /** Agent 运行期间主进程推送权威项目状态 */
    onUpdated(listener: (project: PublicationProject) => void): () => void
  }
  settings: {
    getProviderConfig(): Promise<ProviderConfig>
    setApiKey(apiKey: string): Promise<void>
    clearApiKey(): Promise<void>
    get(): Promise<AppSettings>
    set(patch: Partial<AppSettings>): Promise<AppSettings>
    reset(): Promise<AppSettings>
  }
  agent: {
    start(project: PublicationProject, goal: string): Promise<{ runId: string }>
    pause(): Promise<void>
    resume(project: PublicationProject): Promise<void>
    stop(): Promise<void>
    approve(requestId: string, approved: boolean): Promise<void>
    /** 重启后恢复：把本地状态库里仍挂起的运行与待审批项挂回时间线 */
    restore(
      project?: PublicationProject
    ): Promise<{ interrupted: number; approvals: number; persistent: boolean }>
    onEvent(listener: (event: AgentTimelineEvent) => void): () => void
  }
  checks: {
    runProgrammatic(project: PublicationProject): Promise<CheckResult[]>
  }
  publish: {
    issue(project: PublicationProject): Promise<{
      postId: number
      imageUrl: string
      blockingChecks: CheckResult[]
    }>
    unpublish(postId: number): Promise<void>
  }
  site: {
    isLoggedIn(): Promise<boolean>
    login(): Promise<SiteUser>
    logout(): Promise<void>
    getUser(): Promise<SiteUser | null>
    getMember(): Promise<MemberStatus | null>
    /** 令牌概况：scope 与过期时间，不含令牌本身 */
    session(): Promise<SiteSessionInfo>
    searchSubmissions(query: SubmissionQuery): Promise<SubmissionPage>
    retrieveRag(query: string, topK?: number): Promise<RagResult[]>
    uploadFile(filePath: string, filename: string): Promise<{ url: string }>
    publish(input: { title: string; content: string; tags?: string; images: string[] }): Promise<{
      postId: number
    }>
    unpublish(postId: number): Promise<void>
  }
  window: {
    minimize(): Promise<void>
    toggleMaximize(): Promise<boolean>
    close(): Promise<void>
    isMaximized(): Promise<boolean>
    onMaximizedChanged(listener: (maximized: boolean) => void): () => void
  }
  fonts: {
    list(): Promise<string[]>
  }
  skills: {
    /** 内置 + 用户目录里的外部排版 skill */
    list(): Promise<{ skills: AgentSkill[]; dir: string }>
  }
  files: {
    /** 拖拽进来的 File 对象 → 本地路径（Electron 32+ 用 webUtils） */
    pathForFile(file: File): string
  }
}

export const IPC = {
  projectCreate: 'project:create',
  projectOpen: 'project:open',
  projectOpenPath: 'project:open-path',
  projectSave: 'project:save',
  projectExportPng: 'project:export-png',
  projectExportPdf: 'project:export-pdf',
  projectPreviewHtml: 'project:preview-html',
  projectImportBackground: 'project:import-background',
  projectInsertImages: 'project:insert-images',
  projectImportImagePaths: 'project:import-image-paths',
  projectPasteImage: 'project:paste-image',
  fontsList: 'fonts:list',
  skillsList: 'skills:list',
  projectUpdated: 'project:updated',
  settingsGetProvider: 'settings:get-provider',
  settingsSetApiKey: 'settings:set-api-key',
  settingsClearApiKey: 'settings:clear-api-key',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  settingsReset: 'settings:reset',
  agentStart: 'agent:start',
  agentPause: 'agent:pause',
  agentResume: 'agent:resume',
  agentStop: 'agent:stop',
  agentApprove: 'agent:approve',
  agentRestore: 'agent:restore',
  agentEvent: 'agent:event',
  checksRunProgrammatic: 'checks:run-programmatic',
  publishIssue: 'publish:issue',
  publishUnpublish: 'publish:unpublish',
  siteIsLoggedIn: 'site:is-logged-in',
  siteLogin: 'site:login',
  siteLogout: 'site:logout',
  siteGetUser: 'site:get-user',
  siteGetMember: 'site:get-member',
  siteSession: 'site:session',
  siteSearchSubmissions: 'site:search-submissions',
  siteRetrieveRag: 'site:retrieve-rag',
  siteUploadFile: 'site:upload-file',
  sitePublish: 'site:publish',
  siteUnpublish: 'site:unpublish',
  windowMinimize: 'window:minimize',
  windowToggleMaximize: 'window:toggle-maximize',
  windowClose: 'window:close',
  windowIsMaximized: 'window:is-maximized',
  windowMaximizedChanged: 'window:maximized-changed'
} as const
