/**
 * 桌面端 Agent 宿主：把 Mastra Runtime 接到 Electron 主进程。
 *
 * - 权威项目状态由主进程持有，Agent 的每次 commit 都推送给 Renderer；
 * - 暂停 / 人工接管期间 Renderer 的编辑通过 resume(project) 回灌，Agent 恢复时重新读取；
 * - 模型 API Key 只从系统凭据管理器读取，Renderer 永远拿不到；
 * - Mastra 的 memory / 审批快照存 userData 下的 LibSQL 文件。
 */
import { selectSkills, type AgentTimelineEvent } from '@pressroom/agent-core'
import { MastraHost } from '@pressroom/agent-mastra'
import type { SiteBridge, ToolContext } from '@pressroom/agent-tools'
import { runProgrammaticChecks } from '@pressroom/layout-engine'
import { DeepSeekProvider } from '@pressroom/model-provider'
import type { ModelProvider } from '@pressroom/model-provider'
import type { OperationResult, PublicationProject } from '@pressroom/publication-schema'
import { buildRenderedDocument, renderProject } from '@pressroom/render-engine'
import type { AppSettings } from '../shared/settings'
import { inlineLocalImages } from './asset-inline'
import { getModelApiKey } from './secure-store'
import { listSkills } from './skills-store'
import type { SiteSession } from './site-session'

export interface AgentHostDeps {
  site: SiteSession
  outDir: string
  /** 每次启动都重新读取设置：模型、预算与 skill 以设置页为准 */
  getSettings: () => Promise<AppSettings>
  emit: (event: AgentTimelineEvent) => void
  emitProject: (project: PublicationProject) => void
}

/** 只保留指定页：Agent 渲染单页时用，避免渲染整份项目 */
function pageOf(project: PublicationProject, pageId: string): PublicationProject {
  const pages = project.pages.filter((page) => page.id === pageId)
  return { ...project, pages }
}

export class AgentHost {
  private readonly host: MastraHost
  private project: PublicationProject | null = null
  private paused = false
  private provider: ModelProvider | null = null
  private budget: ToolContext['budget'] = {
    maxSteps: 80,
    maxIterations: 5,
    tokenBudget: 400_000,
    visionBudget: 5,
    retryLimit: 2
  }

  constructor(private readonly deps: AgentHostDeps) {
    this.host = new MastraHost({
      getContext: () => this.buildContext(),
      emit: deps.emit
      // 暂不启用 LibSQL 文件存储：@libsql 原生模块在 asar 里需要额外解包配置，
      // 验证通过后改为 storageUrl: join(app.getPath('userData'), 'mastra.db')
    })
  }

  get isRunning(): boolean {
    return this.host.isRunning
  }

  async start(project: PublicationProject, goal: string): Promise<{ runId: string }> {
    return this.launch(project, goal)
  }

  /** 人工接管后恢复：先把 Renderer 的最新项目状态回灌，再让 Agent 重新读取 */
  async resume(project: PublicationProject): Promise<void> {
    this.paused = false
    await this.launch(
      project,
      '人工已接管并修改了项目，请重新读取当前项目状态，继续完成尚未完成的工作。'
    )
  }

  pause(): void {
    this.paused = true
    this.host.stop('paused')
  }

  stop(): void {
    this.paused = false
    this.host.stop('cancelled')
  }

  approve(requestId: string, approved: boolean, reason?: string): void {
    this.host.approve(requestId, approved, reason)
  }

  // ------------------------------------------------------------------ 内部

  private async launch(project: PublicationProject, goal: string): Promise<{ runId: string }> {
    const apiKey = await getModelApiKey()
    if (!apiKey) throw new Error('请先配置 DeepSeek API Key')

    const settings = await this.deps.getSettings()
    this.project = project
    this.budget = { ...settings.agent }
    this.provider = new DeepSeekProvider({
      apiKey,
      textModel: settings.model.textModel,
      visionModel: settings.model.visionModel,
      thinking: settings.model.thinking,
      reasoningEffort: settings.model.reasoningEffort,
      structuredRepairAttempts: settings.model.structuredRepairAttempts
    })

    return this.host.start(goal, {
      apiKey,
      model: settings.model.textModel,
      thinking: settings.model.thinking,
      reasoningEffort: settings.model.reasoningEffort,
      maxSteps: settings.agent.maxSteps,
      skills: selectSkills(await listSkills(), settings.agent.skillIds),
      mode: settings.agent.mode
    })
  }

  private buildContext(): ToolContext {
    const provider = this.provider
    if (!provider) throw new Error('Agent 尚未启动')
    const site: SiteBridge = {
      searchSubmissions: async (query) => {
        const page = await this.deps.site.searchSubmissions(query)
        return { items: page.items, total: page.total }
      },
      retrieveRag: (query, topK) => this.deps.site.retrieveRag(query, topK),
      searchAssets: async (query) => {
        const keyword = query.trim().toLowerCase()
        return (this.project?.assets ?? [])
          .filter((asset) => !keyword || asset.name.toLowerCase().includes(keyword))
          .map((asset) => ({
            id: asset.id,
            name: asset.name,
            uri: asset.uri,
            width: asset.width,
            height: asset.height
          }))
      }
    }

    return {
      getProject: () => {
        if (!this.project) throw new Error('项目未加载')
        return this.project
      },
      commit: (result: OperationResult) => {
        if (!result.changed) return
        this.project = result.project
        this.deps.emitProject(result.project)
      },
      checks: { run: (project) => runProgrammaticChecks(project) },
      render: {
        buildDocument: async (project, pageId) =>
          buildRenderedDocument(await inlineLocalImages(project), pageId),
        render: async (project, format, outDir, pageId) =>
          renderProject({
            project: await inlineLocalImages(pageId ? pageOf(project, pageId) : project),
            format,
            outDir
          })
      },
      provider,
      site,
      // MastraHost 会覆盖成真实挂起；这里只是满足类型
      requestApproval: async () => false,
      emit: () => undefined,
      budget: this.budget,
      shouldStop: () => this.paused,
      outDir: this.deps.outDir
    }
  }
}
