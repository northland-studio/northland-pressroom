/**
 * 桌面端 Agent 宿主：把 Mastra Runtime 接到 Electron 主进程。
 *
 * - 权威项目状态由主进程持有，Agent 的每次 commit 都推送给 Renderer；
 * - 暂停 / 人工接管期间 Renderer 的编辑通过 resume(project) 回灌，Agent 恢复时重新读取；
 * - 模型 API Key 只从系统凭据管理器读取，Renderer 永远拿不到；
 * - Agent 执行状态 / 挂起快照 / 审批记录存 userData/agent-state 下的本地 LibSQL，
 *   与出版物 `.xpress` 完全分离，也不会上传到任何站点。
 */
import { selectSkills, type AgentTimelineEvent } from '@pressroom/agent-core'
import { MastraHost } from '@pressroom/agent-mastra'
import type { RestoreSummary } from '@pressroom/agent-mastra'
import type { SiteBridge, ToolContext } from '@pressroom/agent-tools'
import { isUsableImageUri } from '@pressroom/agent-tools'
import { runProgrammaticChecks } from '@pressroom/layout-engine'
import { DeepSeekProvider } from '@pressroom/model-provider'
import type { ModelProvider } from '@pressroom/model-provider'
import type { OperationResult, PublicationProject } from '@pressroom/publication-schema'
import { buildRenderedDocument, renderProject } from '@pressroom/render-engine'
import { createId, nowIso } from '@pressroom/shared'
import { nativeImage } from 'electron'
import type { AppSettings } from '../shared/settings'
import { inlineLocalImages } from './asset-inline'
import { createLogger } from './logger'
import { getModelApiKey } from './secure-store'
import { listSkills } from './skills-store'
import type { SiteSession } from './site-session'

const log = createLogger('agent-host')

/** 视觉检查图片长边上限：超过后等比缩小，避免整页大图被模型拒绝 */
const VISION_MAX_EDGE = 1568

export interface AgentHostDeps {
  site: SiteSession
  outDir: string
  /** Agent 本地状态目录（Electron userData 下的 agent-state），不与项目文件混放 */
  stateDir: string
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
      emit: deps.emit,
      stateDir: deps.stateDir,
      onState: (state) => {
        log.info('Agent 状态', state)
        if (!this.project) return
        // 把 Mastra 的运行状态写回项目：此前 agentState 从未被更新过
        this.project = {
          ...this.project,
          agentState: {
            status: state.status,
            runId: state.runId,
            currentStep: state.currentStep,
            updatedAt: nowIso()
          }
        }
        this.deps.emitProject(this.project)
      }
    })
  }

  get isRunning(): boolean {
    return this.host.isRunning
  }

  async start(project: PublicationProject, goal: string): Promise<{ runId: string }> {
    return this.launch(project, goal)
  }

  /**
   * 重启后恢复：把本地状态库里仍挂起的运行与待审批项挂回时间线。
   * 没有配置 API Key 时不恢复——续跑需要模型，交给用户在设置里配置后重试。
   */
  async restore(project?: PublicationProject): Promise<RestoreSummary> {
    const apiKey = await getModelApiKey()
    if (!apiKey) {
      this.deps.emit({
        id: createId('evt'),
        at: nowIso(),
        kind: 'state',
        title: '未恢复上次的 Agent 状态',
        detail: '请先配置 DeepSeek API Key，再重新打开本面板恢复挂起的运行。',
        status: 'skipped'
      })
      return { interrupted: 0, approvals: 0, persistent: false }
    }
    const settings = await this.deps.getSettings()
    if (project) this.project = project
    this.budget = { ...settings.agent }
    this.provider = this.createProvider(apiKey, settings)
    return this.host.restore({
      apiKey,
      model: settings.model.textModel,
      thinking: settings.model.thinking,
      reasoningEffort: settings.model.reasoningEffort,
      maxSteps: settings.agent.maxSteps,
      skills: selectSkills(await listSkills(), settings.agent.skillIds),
      mode: settings.agent.mode
    })
  }

  /** 退出前释放本地状态库句柄（不取消挂起的运行，留给下次启动恢复） */
  async dispose(): Promise<void> {
    await this.host.dispose()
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
    this.provider = this.createProvider(apiKey, settings)
    log.info('启动 Agent', {
      goal,
      mode: settings.agent.mode,
      model: settings.model.textModel,
      thinking: settings.model.thinking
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

  /** 工具侧视觉检查用的模型提供方 */
  private createProvider(apiKey: string, settings: AppSettings): ModelProvider {
    return new DeepSeekProvider({
      apiKey,
      textModel: settings.model.textModel,
      visionModel: settings.model.visionModel,
      thinking: settings.model.thinking,
      reasoningEffort: settings.model.reasoningEffort,
      structuredRepairAttempts: settings.model.structuredRepairAttempts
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
        return (
          (this.project?.assets ?? [])
            .filter((asset) => !keyword || asset.name.toLowerCase().includes(keyword))
            // 不可渲染的地址（asset:// 之类）不暴露给 Agent，避免插进去变成空白图
            .filter((asset) => isUsableImageUri(asset.uri))
            .map((asset) => ({
              id: asset.id,
              name: asset.name,
              uri: asset.uri,
              width: asset.width,
              height: asset.height
            }))
        )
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
          }),
        // 视觉检查：整页 PNG 往往几 MB，先等比缩到长边 1568px 再交给模型
        renderForVision: async (project, outDir, pageId) => {
          const rendered = await renderProject({
            project: await inlineLocalImages(pageId ? pageOf(project, pageId) : project),
            format: 'png',
            outDir
          })
          const image = nativeImage.createFromPath(rendered.filePath)
          const size = image.getSize()
          const scale = Math.min(1, VISION_MAX_EDGE / Math.max(size.width, size.height, 1))
          const resized =
            scale < 1
              ? image.resize({
                  width: Math.round(size.width * scale),
                  height: Math.round(size.height * scale),
                  quality: 'good'
                })
              : image
          const finalSize = resized.getSize()
          return {
            dataUrl: `data:image/png;base64,${resized.toPNG().toString('base64')}`,
            width: finalSize.width,
            height: finalSize.height,
            filePath: rendered.filePath
          }
        }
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
