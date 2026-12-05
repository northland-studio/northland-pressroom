import { BrowserWindow, dialog, ipcMain } from 'electron'
import { createEmptyProject, type PublicationProject } from '@pressroom/publication-schema'
import { IPC, type ProviderConfig } from '../shared/ipc'
import { loadProjectFile, saveProjectFile } from './project-store'
import { clearModelApiKey, hasModelApiKey, setModelApiKey } from './secure-store'

const DEFAULT_PROVIDER: Omit<ProviderConfig, 'hasApiKey'> = {
  provider: 'deepseek',
  textModel: 'deepseek-chat',
  visionModel: 'deepseek-flash'
}

function notImplemented(channel: string) {
  return (): never => {
    throw new Error(`[pressroom] ${channel} 尚未实现`)
  }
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

  // 以下能力在后续 Phase 实现（Agent Runtime / Render / Checks / Export）
  ipcMain.handle(IPC.projectExportPng, notImplemented(IPC.projectExportPng))
  ipcMain.handle(IPC.projectExportPdf, notImplemented(IPC.projectExportPdf))
  ipcMain.handle(IPC.agentStart, notImplemented(IPC.agentStart))
  ipcMain.handle(IPC.agentPause, notImplemented(IPC.agentPause))
  ipcMain.handle(IPC.agentResume, notImplemented(IPC.agentResume))
  ipcMain.handle(IPC.agentStop, notImplemented(IPC.agentStop))
  ipcMain.handle(IPC.agentApprove, notImplemented(IPC.agentApprove))
  ipcMain.handle(IPC.checksRunProgrammatic, notImplemented(IPC.checksRunProgrammatic))

  void emitToRenderer
}
