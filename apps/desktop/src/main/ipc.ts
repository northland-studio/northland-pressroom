import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { runProgrammaticChecks } from '@pressroom/layout-engine'
import { createEmptyProject, type PublicationProject } from '@pressroom/publication-schema'
import { buildRenderedDocument, renderProject } from '@pressroom/render-engine'
import type { SubmissionQuery } from '@pressroom/site-xuanjian'
import { IPC, type ProviderConfig } from '../shared/ipc'
import { AgentHost } from './agent-host'
import { loadProjectFile, saveProjectFile } from './project-store'
import { clearModelApiKey, hasModelApiKey, setModelApiKey } from './secure-store'
import { SiteSession } from './site-session'

const DEFAULT_PROVIDER: Omit<ProviderConfig, 'hasApiKey'> = {
  provider: 'deepseek',
  textModel: 'deepseek-chat',
  visionModel: 'deepseek-flash'
}

function emitToRenderer(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(channel, payload)
  }
}

export function registerIpcHandlers(): void {
  ipcMain.handle(
    IPC.projectCreate,
    async (_event, input: { publicationType: string; title: string; issue?: string }) => {
      const project = createEmptyProject(input)
      const result = await dialog.showSaveDialog({
        title: '保存新项目',
        defaultPath: `${input.issue ?? 'issue'}.xpress`,
        filters: [{ name: 'Pressroom Project', extensions: ['xpress'] }]
      })
      if (result.canceled || !result.filePath) return null
      await saveProjectFile(project, result.filePath)
      return { filePath: result.filePath, project }
    }
  )

  ipcMain.handle(IPC.projectOpen, async () => {
    const result = await dialog.showOpenDialog({
      title: '打开项目',
      properties: ['openFile'],
      filters: [{ name: 'Pressroom Project', extensions: ['xpress'] }]
    })
    if (result.canceled || !result.filePaths[0]) return null
    return loadProjectFile(result.filePaths[0])
  })

  ipcMain.handle(IPC.projectOpenPath, async (_event, filePath: string) => loadProjectFile(filePath))

  ipcMain.handle(
    IPC.projectSave,
    async (_event, project: PublicationProject, filePath?: string) => {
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
      return { filePath: target, project }
    }
  )

  ipcMain.handle(IPC.settingsGetProvider, async (): Promise<ProviderConfig> => {
    return { ...DEFAULT_PROVIDER, hasApiKey: await hasModelApiKey() }
  })

  ipcMain.handle(IPC.settingsSetApiKey, async (_event, apiKey: string) => {
    if (typeof apiKey !== 'string' || apiKey.trim().length === 0) {
      throw new Error('API Key 不能为空')
    }
    await setModelApiKey(apiKey.trim())
  })

  ipcMain.handle(IPC.settingsClearApiKey, async () => {
    await clearModelApiKey()
  })

  const site = new SiteSession()

  ipcMain.handle(IPC.siteIsLoggedIn, async () => site.isLoggedIn())
  ipcMain.handle(IPC.siteLogin, async () => site.login())
  ipcMain.handle(IPC.siteLogout, async () => site.logout())
  ipcMain.handle(IPC.siteGetUser, async () => site.getUser())
  ipcMain.handle(IPC.siteSearchSubmissions, async (_event, query: SubmissionQuery) =>
    site.searchSubmissions(query ?? {})
  )
  ipcMain.handle(IPC.siteRetrieveRag, async (_event, query: string, topK?: number) =>
    site.retrieveRag(query, topK)
  )
  ipcMain.handle(IPC.siteUploadFile, async (_event, filePath: string, filename?: string) => {
    const content = await readFile(filePath)
    const url = await site.uploadFile(
      filePath,
      filename ?? basename(filePath),
      new Uint8Array(content)
    )
    return { url }
  })
  ipcMain.handle(
    IPC.sitePublish,
    async (_event, input: { title: string; content: string; tags?: string; images: string[] }) =>
      site.publish(input)
  )
  ipcMain.handle(IPC.siteUnpublish, async (_event, postId: number) => site.unpublish(postId))

  // ---------------------------------------------------------------- 渲染与检查

  ipcMain.handle(IPC.projectPreviewHtml, async (_event, project: PublicationProject) => {
    const document = buildRenderedDocument(project)
    return { html: document.html, width: document.width, height: document.height }
  })

  const exportProject = async (
    project: PublicationProject,
    format: 'png' | 'pdf'
  ): Promise<{ filePath: string } | null> => {
    const result = await dialog.showSaveDialog({
      title: format === 'png' ? '导出 PNG' : '导出 PDF',
      defaultPath: `${project.issue ?? project.title}.${format}`,
      filters: [{ name: format.toUpperCase(), extensions: [format] }]
    })
    if (result.canceled || !result.filePath) return null
    const rendered = await renderProject({
      project,
      format,
      outDir: dirname(result.filePath),
      fileName: basename(result.filePath)
    })
    return { filePath: rendered.filePath }
  }

  ipcMain.handle(IPC.projectExportPng, async (_event, project: PublicationProject) =>
    exportProject(project, 'png')
  )
  ipcMain.handle(IPC.projectExportPdf, async (_event, project: PublicationProject) =>
    exportProject(project, 'pdf')
  )

  ipcMain.handle(IPC.checksRunProgrammatic, async (_event, project: PublicationProject) =>
    runProgrammaticChecks(project)
  )

  // -------------------------------------------------------------------- 发布

  ipcMain.handle(IPC.publishIssue, async (_event, project: PublicationProject) => {
    const checks = runProgrammaticChecks(project)
    const blocking = checks.filter((check) => check.severity === 'error')
    const missingMetadata = !project.metadata.title || !project.metadata.issue
    if (blocking.length > 0 || missingMetadata) {
      return { postId: 0, imageUrl: '', blockingChecks: blocking }
    }

    const outDir = await mkdtemp(join(tmpdir(), 'pressroom-publish-'))
    const rendered = await renderProject({
      project,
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

  ipcMain.handle(IPC.publishUnpublish, async (_event, postId: number) => site.unpublish(postId))

  // -------------------------------------------------------------------- Agent

  const agentOutDir = join(tmpdir(), 'pressroom-agent')
  const agent = new AgentHost({
    site,
    outDir: agentOutDir,
    emit: (event) => emitToRenderer(IPC.agentEvent, event),
    emitProject: (project) => emitToRenderer(IPC.projectUpdated, project)
  })

  ipcMain.handle(IPC.agentStart, async (_event, project: PublicationProject, goal: string) =>
    agent.start(project, goal)
  )
  ipcMain.handle(IPC.agentPause, async () => agent.pause())
  ipcMain.handle(IPC.agentResume, async (_event, project: PublicationProject) =>
    agent.resume(project)
  )
  ipcMain.handle(IPC.agentStop, async () => agent.stop())
  ipcMain.handle(IPC.agentApprove, async (_event, requestId: string, approved: boolean) =>
    agent.approve(requestId, approved)
  )
}
