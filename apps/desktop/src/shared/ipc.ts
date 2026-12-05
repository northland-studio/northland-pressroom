import type { CheckResult, PublicationProject } from '@pressroom/publication-schema'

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
    create(input: { publicationType: string; title: string; issue?: string }): Promise<ProjectFile>
    open(): Promise<ProjectFile | null>
    openPath(filePath: string): Promise<ProjectFile>
    save(project: PublicationProject, filePath?: string): Promise<ProjectFile>
    exportPng(project: PublicationProject): Promise<{ filePath: string } | null>
    exportPdf(project: PublicationProject): Promise<{ filePath: string } | null>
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
}

export const IPC = {
  projectCreate: 'project:create',
  projectOpen: 'project:open',
  projectOpenPath: 'project:open-path',
  projectSave: 'project:save',
  projectExportPng: 'project:export-png',
  projectExportPdf: 'project:export-pdf',
  settingsGetProvider: 'settings:get-provider',
  settingsSetApiKey: 'settings:set-api-key',
  settingsClearApiKey: 'settings:clear-api-key',
  agentStart: 'agent:start',
  agentPause: 'agent:pause',
  agentResume: 'agent:resume',
  agentStop: 'agent:stop',
  agentApprove: 'agent:approve',
  agentEvent: 'agent:event',
  checksRunProgrammatic: 'checks:run-programmatic'
} as const
