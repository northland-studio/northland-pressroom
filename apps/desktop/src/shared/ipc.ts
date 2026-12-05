import type { CheckResult, PublicationProject } from '@pressroom/publication-schema'
import type { RagResult, SiteUser, SubmissionPage, SubmissionQuery } from '@pressroom/site-xuanjian'

export interface ProviderConfig {
  provider: string
  textModel: string
  visionModel: string
  hasApiKey: boolean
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
    }): Promise<ProjectFile | null>
    open(): Promise<ProjectFile | null>
    openPath(filePath: string): Promise<ProjectFile>
    save(project: PublicationProject, filePath?: string): Promise<ProjectFile | null>
    exportPng(project: PublicationProject): Promise<{ filePath: string } | null>
    exportPdf(project: PublicationProject): Promise<{ filePath: string } | null>
    previewHtml(
      project: PublicationProject
    ): Promise<{ html: string; width: number; height: number }>
    /** Agent 运行期间主进程推送权威项目状态 */
    onUpdated(listener: (project: PublicationProject) => void): () => void
  }
  settings: {
    getProviderConfig(): Promise<ProviderConfig>
    setApiKey(apiKey: string): Promise<void>
    clearApiKey(): Promise<void>
  }
  agent: {
    start(project: PublicationProject, goal: string): Promise<{ runId: string }>
    pause(): Promise<void>
    resume(project: PublicationProject): Promise<void>
    stop(): Promise<void>
    approve(requestId: string, approved: boolean): Promise<void>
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
    searchSubmissions(query: SubmissionQuery): Promise<SubmissionPage>
    retrieveRag(query: string, topK?: number): Promise<RagResult[]>
    uploadFile(filePath: string, filename: string): Promise<{ url: string }>
    publish(input: { title: string; content: string; tags?: string; images: string[] }): Promise<{
      postId: number
    }>
    unpublish(postId: number): Promise<void>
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
  projectUpdated: 'project:updated',
  settingsGetProvider: 'settings:get-provider',
  settingsSetApiKey: 'settings:set-api-key',
  settingsClearApiKey: 'settings:clear-api-key',
  agentStart: 'agent:start',
  agentPause: 'agent:pause',
  agentResume: 'agent:resume',
  agentStop: 'agent:stop',
  agentApprove: 'agent:approve',
  agentEvent: 'agent:event',
  checksRunProgrammatic: 'checks:run-programmatic',
  publishIssue: 'publish:issue',
  publishUnpublish: 'publish:unpublish',
  siteIsLoggedIn: 'site:is-logged-in',
  siteLogin: 'site:login',
  siteLogout: 'site:logout',
  siteGetUser: 'site:get-user',
  siteSearchSubmissions: 'site:search-submissions',
  siteRetrieveRag: 'site:retrieve-rag',
  siteUploadFile: 'site:upload-file',
  sitePublish: 'site:publish',
  siteUnpublish: 'site:unpublish'
} as const
