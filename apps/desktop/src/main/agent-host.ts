import { AgentRuntime, selectSkills, type AgentTimelineEvent } from '@pressroom/agent-core'
import { AGENT_TOOLS, type SiteBridge, type ToolContext } from '@pressroom/agent-tools'
import { runProgrammaticChecks } from '@pressroom/layout-engine'
import { DeepSeekProvider, type ModelProvider } from '@pressroom/model-provider'
import type { OperationResult, PublicationProject } from '@pressroom/publication-schema'
import { buildRenderedDocument, renderProject } from '@pressroom/render-engine'
import type { AppSettings } from '../shared/settings'
import { getModelApiKey } from './secure-store'
import { listSkills } from './skills-store'
import { inlineLocalImages } from './asset-inline'
import type { SiteSession } from './site-session'

export interface AgentHostDeps {
  site: SiteSession
  outDir: string
  /** 每次启动都重新读取设置：模型与预算以设置页为准 */
  getSettings: () => Promise<AppSettings>
  emit: (event: AgentTimelineEvent) => void
  emitProject: (project: PublicationProject) => void
}

/** 只保留指定页：Agent 渲染单页时用，避免渲染整份项目 */
function pageOf(project: PublicationProject, pageId: string): PublicationProject {
  const pages = project.pages.filter((page) => page.id === pageId)
  return { ...project, pages }
}

/**
 * 主进程中的 Agent 宿主。
 *
 * - 运行期间权威项目状态由主进程持有，Agent 的每次 commit 都会推送给 Renderer；
 * - 暂停 / 接管期间 Renderer 的人工编辑通过 resume(project) 回灌，Agent 恢复时重新读取；
 * - 模型 API Key 只从系统凭据管理器读取，不进入项目文件与日志。
 */
export class AgentHost {
  private runtime: AgentRuntime | null = null
  private project: PublicationProject | null = null
  private running = false

  constructor(private readonly deps: AgentHostDeps) {}

  get isRunning(): boolean {
    return this.running
  }

  async start(project: PublicationProject, goal: string): Promise<{ runId: string }> {
    if (this.running) throw new Error('Agent 已在运行')
    const apiKey = await getModelApiKey()
    if (!apiKey) throw new Error('请先配置 DeepSeek API Key')

    this.project = project
    const settings = await this.deps.getSettings()
    const provider = new DeepSeekProvider({
      apiKey,
      textModel: settings.model.textModel,
      visionModel: settings.model.visionModel,
      thinking: settings.model.thinking,
      reasoningEffort: settings.model.reasoningEffort,
      structuredRepairAttempts: settings.model.structuredRepairAttempts
    })
    this.runtime = new AgentRuntime({
      provider,
      tools: AGENT_TOOLS,
      skills: selectSkills(await listSkills(), settings.agent.skillIds),
      ctx: this.buildContext(provider, settings),
      onEvent: this.deps.emit
    })

    this.running = true
    const done = this.runtime.start(goal)
    const runId = this.runtime.run?.runId ?? ''
    void done
      .catch((error: unknown) => {
        this.deps.emit({
          id: `err_${Date.now()}`,
          at: new Date().toISOString(),
          kind: 'error',
          title: 'Agent 运行失败',
          detail: error instanceof Error ? error.message : String(error),
          status: 'failed'
        })
      })
      .finally(() => {
        this.running = false
      })
    return { runId }
  }

  pause(): void {
    this.runtime?.pause()
  }

  /** 人工接管后恢复：先把 Renderer 的最新项目状态回灌，再让 Agent 重新读取 */
  async resume(project: PublicationProject): Promise<void> {
    if (!this.runtime) throw new Error('Agent 尚未启动')
    this.project = project
    this.running = true
    void this.runtime
      .resume()
      .catch((error: unknown) => {
        this.deps.emit({
          id: `err_${Date.now()}`,
          at: new Date().toISOString(),
          kind: 'error',
          title: 'Agent 恢复失败',
          detail: error instanceof Error ? error.message : String(error),
          status: 'failed'
        })
      })
      .finally(() => {
        this.running = false
      })
  }

  stop(): void {
    this.runtime?.stop()
    this.running = false
  }

  approve(requestId: string, approved: boolean): void {
    this.runtime?.approve(requestId, approved)
  }

  // ------------------------------------------------------------------ 内部

  private buildContext(provider: ModelProvider, settings: AppSettings): ToolContext {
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
      requestApproval: async () => false,
      emit: () => undefined,
      budget: settings.agent,
      shouldStop: () => false,
      outDir: this.deps.outDir
    }
  }
}
