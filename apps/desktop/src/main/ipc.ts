import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { BrowserWindow, app, dialog, ipcMain, nativeImage, shell } from 'electron'
import { AGENT_STATE_DIR_NAME } from '@pressroom/agent-mastra'
import { runProgrammaticChecks } from '@pressroom/layout-engine'
import { createEmptyProject, type PublicationProject } from '@pressroom/publication-schema'
import { buildRenderedDocument, renderAllPagesPng, renderProject } from '@pressroom/render-engine'
import type { SubmissionQuery } from '@pressroom/site-xuanjian'
import {
  IPC,
  type CustomFontFile,
  type LogLevel,
  type ProviderConfig,
  type SiteSessionInfo,
  type SkillImportResult
} from '../shared/ipc'
import type { AppSettings } from '../shared/settings'
import { AgentHost } from './agent-host'
import { inlineLocalImages } from './asset-inline'
import { fontsDir, importFontFiles, listCustomFonts, scanSystemFonts } from './font-list'
import { importImageFromPath, pickAndImportImages, saveClipboardImage } from './image-insert'
import { createLogger, currentLogPath, logsDirectory } from './logger'
import { loadProjectFile, saveProjectFile } from './project-store'
import {
  deleteSkill,
  ensureSkillsDir,
  importSkillFiles,
  listSkills,
  skillsDir
} from './skills-store'
import { clearModelApiKey, getOAuthTokens, hasModelApiKey, setModelApiKey } from './secure-store'
import { getSettings, resetSettings, setSettings } from './settings-store'
import { SiteSession } from './site-session'

const PROVIDER_ID = 'deepseek'
const log = createLogger('ipc')

/** 统一包裹 IPC handler：记录耗时与异常，避免错误只留在渲染层 */
function handle<TArgs extends unknown[], TResult>(
  channel: string,
  listener: (event: Electron.IpcMainInvokeEvent, ...args: TArgs) => TResult | Promise<TResult>
): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]) => {
    const started = Date.now()
    try {
      const result = await listener(event, ...(args as TArgs))
      log.debug('IPC 完成', { channel, ms: Date.now() - started })
      return result
    } catch (error) {
      log.error('IPC 失败', { channel, ms: Date.now() - started, error })
      throw error
    }
  })
}

function emitToRenderer(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(channel, payload)
  }
}

/** 记录最近打开的文件（最多 10 条） */
async function rememberRecent(filePath: string): Promise<void> {
  try {
    const current = await getSettings()
    const recentFiles = [
      filePath,
      ...current.recentFiles.filter((item) => item !== filePath)
    ].slice(0, 10)
    await setSettings({ recentFiles })
  } catch (error) {
    log.warn('写入近期文件失败', { filePath, error })
  }
}

export function registerIpcHandlers(): void {
  handle(
    IPC.projectCreate,
    async (
      _event,
      input: {
        publicationType: string
        title: string
        issue?: string
        canvas?: { width: number; height: number; unit: 'px' | 'mm'; dpi?: number }
      }
    ) => {
      const project = createEmptyProject(input)
      const result = await dialog.showSaveDialog({
        title: '保存新项目',
        defaultPath: `${input.issue ?? 'issue'}.xpress`,
        filters: [{ name: 'Pressroom Project', extensions: ['xpress'] }]
      })
      if (result.canceled || !result.filePath) return null
      await saveProjectFile(project, result.filePath)
      await rememberRecent(result.filePath)
      return { filePath: result.filePath, project }
    }
  )

  handle(IPC.projectImportBackground, async (_event, filePath: string | null) => {
    if (!filePath) throw new Error('请先保存项目，再导入底图')
    const picked = await dialog.showOpenDialog({
      title: '选择报纸底图',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    })
    if (picked.canceled || !picked.filePaths[0]) return null

    // 项目文件纯自包含：底图直接转 data URL，不再复制进 .assets
    const imported = await importImageFromPath(picked.filePaths[0], filePath)
    const size = nativeImage.createFromPath(picked.filePaths[0]).getSize()
    if (size.width === 0 || size.height === 0) throw new Error('无法读取底图尺寸，请换一张图片')

    return {
      uri: imported.uri,
      width: size.width,
      height: size.height,
      name: imported.name
    }
  })

  handle(IPC.projectInsertImages, async (_event, filePath: string | null) =>
    pickAndImportImages(filePath)
  )

  handle(
    IPC.projectImportImagePaths,
    async (_event, filePath: string | null, sources: string[]) => {
      if (!filePath) throw new Error('请先保存项目，再插入图片')
      const imported = []
      for (const source of sources) {
        imported.push(await importImageFromPath(source, filePath))
      }
      return imported
    }
  )

  handle(IPC.projectPasteImage, async (_event, filePath: string | null) =>
    saveClipboardImage(filePath)
  )

  handle(IPC.fontsList, async () => scanSystemFonts())

  handle(IPC.fontsImport, async (): Promise<SkillImportResult> => {
    const picked = await dialog.showOpenDialog({
      title: '导入字体',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '字体', extensions: ['ttf', 'otf', 'ttc', 'otc', 'woff', 'woff2'] }]
    })
    if (picked.canceled || picked.filePaths.length === 0) return { imported: 0, failed: [] }
    const result = await importFontFiles(picked.filePaths)
    log.info('导入字体', result)
    return result
  })

  handle(IPC.fontsListCustom, async (): Promise<CustomFontFile[]> => listCustomFonts())

  handle(IPC.fontsOpenDir, async () => {
    const result = await shell.openPath(fontsDir())
    if (result) throw new Error(result)
  })

  handle(IPC.skillsList, async () => ({ skills: await listSkills(), dir: skillsDir() }))

  handle(IPC.skillsImport, async (_event, paths: string[] | null): Promise<SkillImportResult> => {
    let sources = paths
    if (!sources || sources.length === 0) {
      const picked = await dialog.showOpenDialog({
        title: '导入排版 Skill',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Markdown', extensions: ['md'] }]
      })
      if (picked.canceled) return { imported: 0, failed: [] }
      sources = picked.filePaths
    }
    ensureSkillsDir()
    const result = await importSkillFiles(sources)
    log.info('导入 skill', result)
    return result
  })

  handle(IPC.skillsDelete, async (_event, id: string) => {
    await deleteSkill(id)
    log.info('删除 skill', { id })
  })

  handle(IPC.skillsOpenDir, async () => {
    ensureSkillsDir()
    const result = await shell.openPath(skillsDir())
    if (result) throw new Error(result)
  })

  handle(
    IPC.logsWrite,
    async (_event, level: LogLevel, module: string, message: string, meta?: unknown) => {
      const safeLevel: LogLevel =
        level === 'debug' || level === 'info' || level === 'warn' || level === 'error'
          ? level
          : 'info'
      createLogger(module || 'renderer')[safeLevel](message, meta)
    }
  )

  handle(IPC.logsPath, async () => currentLogPath())

  handle(IPC.logsOpenDir, async () => {
    const result = await shell.openPath(logsDirectory())
    if (result) throw new Error(result)
  })

  handle(IPC.projectOpen, async () => {
    const result = await dialog.showOpenDialog({
      title: '打开项目',
      properties: ['openFile'],
      filters: [{ name: 'Pressroom Project', extensions: ['xpress'] }]
    })
    if (result.canceled || !result.filePaths[0]) return null
    const loaded = await loadProjectFile(result.filePaths[0])
    await rememberRecent(result.filePaths[0])
    return loaded
  })

  handle(IPC.projectOpenPath, async (_event, filePath: string) => {
    const loaded = await loadProjectFile(filePath)
    await rememberRecent(filePath)
    return loaded
  })

  handle(IPC.projectSave, async (_event, project: PublicationProject, filePath?: string) => {
    let target = filePath
    if (!target) {
      const result = await dialog.showSaveDialog({
        title: '保存项目',
        filters: [{ name: 'Pressroom Project', extensions: ['xpress'] }]
      })
      if (result.canceled || !result.filePath) return null
      target = result.filePath
    }
    await saveProjectFile(project, target)
    await rememberRecent(target)
    return { filePath: target, project }
  })

  handle(IPC.settingsGetProvider, async (): Promise<ProviderConfig> => {
    const settings = await getSettings()
    return {
      provider: PROVIDER_ID,
      textModel: settings.model.textModel,
      visionModel: settings.model.visionModel,
      hasApiKey: await hasModelApiKey()
    }
  })

  handle(IPC.settingsSetApiKey, async (_event, apiKey: string) => {
    if (typeof apiKey !== 'string' || apiKey.trim().length === 0) {
      throw new Error('API Key 不能为空')
    }
    await setModelApiKey(apiKey.trim())
  })

  handle(IPC.settingsClearApiKey, async () => {
    await clearModelApiKey()
  })

  handle(IPC.settingsGet, async (): Promise<AppSettings> => getSettings())

  handle(IPC.settingsSet, async (_event, patch: Partial<AppSettings>) => setSettings(patch ?? {}))

  handle(IPC.settingsReset, async (): Promise<AppSettings> => resetSettings())

  const site = new SiteSession()

  handle(IPC.siteIsLoggedIn, async () => site.isLoggedIn())
  handle(IPC.siteLogin, async () => site.login())
  handle(IPC.siteLogout, async () => site.logout())
  handle(IPC.siteGetUser, async () => site.getUser())
  handle(IPC.siteGetMember, async () => site.getMember())
  handle(IPC.siteSession, async (): Promise<SiteSessionInfo> => {
    const tokens = await getOAuthTokens()
    if (!tokens) return { loggedIn: false }
    return { loggedIn: true, scope: tokens.scope, expiresAt: tokens.expiresAt }
  })
  handle(IPC.siteSearchSubmissions, async (_event, query: SubmissionQuery) =>
    site.searchSubmissions(query ?? {})
  )
  handle(IPC.siteRetrieveRag, async (_event, query: string, topK?: number) =>
    site.retrieveRag(query, topK)
  )
  handle(IPC.siteUploadFile, async (_event, filePath: string, filename?: string) => {
    const content = await readFile(filePath)
    const url = await site.uploadFile(
      filePath,
      filename ?? basename(filePath),
      new Uint8Array(content)
    )
    return { url }
  })
  handle(
    IPC.sitePublish,
    async (_event, input: { title: string; content: string; tags?: string; images: string[] }) =>
      site.publish(input)
  )
  handle(IPC.siteUnpublish, async (_event, postId: number) => site.unpublish(postId))

  // ---------------------------------------------------------------- 渲染与检查

  handle(IPC.projectPreviewHtml, async (_event, project: PublicationProject, pageId?: string) => {
    const document = buildRenderedDocument(await inlineLocalImages(project), pageId)
    return { html: document.html, width: document.width, height: document.height }
  })

  const exportProject = async (
    project: PublicationProject,
    format: 'png' | 'pdf'
  ): Promise<{ filePath: string; filePaths: string[] } | null> => {
    const inlined = await inlineLocalImages(project)
    const base = project.issue ?? project.title ?? 'render'

    if (format === 'png') {
      // PNG 每页一个文件：让用户选目录
      const picked = await dialog.showOpenDialog({
        title: '导出 PNG（每页一个文件）',
        defaultPath: base,
        properties: ['openDirectory', 'createDirectory']
      })
      if (picked.canceled || !picked.filePaths[0]) return null
      const rendered = await renderAllPagesPng(inlined, picked.filePaths[0], base)
      const filePaths = rendered.map((page) => page.filePath)
      return { filePath: filePaths[0] ?? '', filePaths }
    }

    const result = await dialog.showSaveDialog({
      title: '导出 PDF',
      defaultPath: `${base}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (result.canceled || !result.filePath) return null
    const rendered = await renderProject({
      project: inlined,
      format,
      outDir: dirname(result.filePath),
      fileName: basename(result.filePath)
    })
    return { filePath: rendered.filePath, filePaths: [rendered.filePath] }
  }

  handle(IPC.projectExportPng, async (_event, project: PublicationProject) => {
    const result = await exportProject(project, 'png')
    return result ? { filePaths: result.filePaths } : null
  })
  handle(IPC.projectExportPdf, async (_event, project: PublicationProject) => {
    const result = await exportProject(project, 'pdf')
    return result ? { filePath: result.filePath } : null
  })

  handle(IPC.checksRunProgrammatic, async (_event, project: PublicationProject) =>
    runProgrammaticChecks(project)
  )

  // -------------------------------------------------------------------- 发布

  handle(IPC.publishIssue, async (_event, project: PublicationProject) => {
    const checks = runProgrammaticChecks(project)
    const blocking = checks.filter((check) => check.severity === 'error')
    const missingMetadata = !project.metadata.title || !project.metadata.issue
    if (blocking.length > 0 || missingMetadata) {
      return { postId: 0, imageUrl: '', blockingChecks: blocking }
    }

    const outDir = await mkdtemp(join(tmpdir(), 'pressroom-publish-'))
    const rendered = await renderProject({
      project: await inlineLocalImages(project),
      format: 'png',
      outDir,
      fileName: `${project.metadata.issue ?? 'issue'}.png`
    })
    const imageUrl = await site.uploadFile(
      rendered.filePath,
      basename(rendered.filePath),
      new Uint8Array(await readFile(rendered.filePath))
    )

    const title = `${project.metadata.title} ${project.metadata.issue ?? ''}（${
      project.metadata.date ?? new Date().toISOString().slice(0, 10)
    }）`.trim()
    const content = [
      '本期由 Northland Pressroom 生成。',
      project.metadata.issue ? `期号：${project.metadata.issue}` : '',
      project.metadata.editor ? `编辑：${project.metadata.editor}` : '',
      project.metadata.publisher ? `发布：${project.metadata.publisher}` : ''
    ]
      .filter(Boolean)
      .join('\n')

    const published = await site.publish({ title, content, tags: '周报', images: [imageUrl] })
    return { postId: published.postId, imageUrl, blockingChecks: [] }
  })

  handle(IPC.publishUnpublish, async (_event, postId: number) => site.unpublish(postId))

  // -------------------------------------------------------------------- Agent

  const agentOutDir = join(tmpdir(), 'pressroom-agent')
  const agent = new AgentHost({
    site,
    outDir: agentOutDir,
    // Agent 内部执行状态与出版物 .xpress 分离：固定放在 userData 下
    stateDir: join(app.getPath('userData'), AGENT_STATE_DIR_NAME),
    getSettings,
    emit: (event) => emitToRenderer(IPC.agentEvent, event),
    emitProject: (project) => emitToRenderer(IPC.projectUpdated, project)
  })

  handle(IPC.agentStart, async (_event, project: PublicationProject, goal: string) =>
    agent.start(project, goal)
  )
  handle(IPC.agentPause, async () => agent.pause())
  handle(IPC.agentResume, async (_event, project: PublicationProject) => agent.resume(project))
  handle(IPC.agentStop, async () => agent.stop())
  handle(IPC.agentApprove, async (_event, requestId: string, approved: boolean) =>
    agent.approve(requestId, approved)
  )
  handle(IPC.agentRestore, async (_event, project?: PublicationProject) => agent.restore(project))

  // 退出时只释放数据库句柄：挂起的运行与待审批项留给下次启动恢复
  app.on('before-quit', () => {
    void agent.dispose().catch((error: unknown) => {
      console.error('[main] 释放 Agent 状态库失败', error)
    })
  })
}
