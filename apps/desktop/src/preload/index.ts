import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { PublicationProject } from '@pressroom/publication-schema'
import { IPC, type AgentTimelineEvent, type PressroomApi } from '../shared/ipc'

const api: PressroomApi = {
  project: {
    create: (input) => ipcRenderer.invoke(IPC.projectCreate, input),
    open: () => ipcRenderer.invoke(IPC.projectOpen),
    openPath: (filePath) => ipcRenderer.invoke(IPC.projectOpenPath, filePath),
    save: (project, filePath) => ipcRenderer.invoke(IPC.projectSave, project, filePath),
    exportPng: (project) => ipcRenderer.invoke(IPC.projectExportPng, project),
    exportPdf: (project) => ipcRenderer.invoke(IPC.projectExportPdf, project),
    previewHtml: (project, pageId) => ipcRenderer.invoke(IPC.projectPreviewHtml, project, pageId),
    importBackground: (filePath) => ipcRenderer.invoke(IPC.projectImportBackground, filePath),
    insertImages: (filePath) => ipcRenderer.invoke(IPC.projectInsertImages, filePath),
    importImagePaths: (filePath, sources) =>
      ipcRenderer.invoke(IPC.projectImportImagePaths, filePath, sources),
    pasteImage: (filePath) => ipcRenderer.invoke(IPC.projectPasteImage, filePath),
    onUpdated: (listener) => {
      const handler = (_event: unknown, project: PublicationProject): void => listener(project)
      ipcRenderer.on(IPC.projectUpdated, handler)
      return () => {
        ipcRenderer.off(IPC.projectUpdated, handler)
      }
    }
  },
  settings: {
    getProviderConfig: () => ipcRenderer.invoke(IPC.settingsGetProvider),
    setApiKey: (apiKey) => ipcRenderer.invoke(IPC.settingsSetApiKey, apiKey),
    clearApiKey: () => ipcRenderer.invoke(IPC.settingsClearApiKey),
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    set: (patch) => ipcRenderer.invoke(IPC.settingsSet, patch),
    reset: () => ipcRenderer.invoke(IPC.settingsReset)
  },
  agent: {
    start: (project, goal) => ipcRenderer.invoke(IPC.agentStart, project, goal),
    pause: () => ipcRenderer.invoke(IPC.agentPause),
    resume: (project) => ipcRenderer.invoke(IPC.agentResume, project),
    stop: () => ipcRenderer.invoke(IPC.agentStop),
    approve: (requestId, approved) => ipcRenderer.invoke(IPC.agentApprove, requestId, approved),
    restore: (project) => ipcRenderer.invoke(IPC.agentRestore, project),
    onEvent: (listener: (event: AgentTimelineEvent) => void) => {
      const handler = (_event: unknown, payload: AgentTimelineEvent): void => listener(payload)
      ipcRenderer.on(IPC.agentEvent, handler)
      return () => {
        ipcRenderer.off(IPC.agentEvent, handler)
      }
    }
  },
  checks: {
    runProgrammatic: (project) => ipcRenderer.invoke(IPC.checksRunProgrammatic, project)
  },
  publish: {
    issue: (project) => ipcRenderer.invoke(IPC.publishIssue, project),
    unpublish: (postId) => ipcRenderer.invoke(IPC.publishUnpublish, postId)
  },
  site: {
    isLoggedIn: () => ipcRenderer.invoke(IPC.siteIsLoggedIn),
    login: () => ipcRenderer.invoke(IPC.siteLogin),
    logout: () => ipcRenderer.invoke(IPC.siteLogout),
    getUser: () => ipcRenderer.invoke(IPC.siteGetUser),
    getMember: () => ipcRenderer.invoke(IPC.siteGetMember),
    session: () => ipcRenderer.invoke(IPC.siteSession),
    searchSubmissions: (query) => ipcRenderer.invoke(IPC.siteSearchSubmissions, query),
    retrieveRag: (query, topK) => ipcRenderer.invoke(IPC.siteRetrieveRag, query, topK),
    uploadFile: (filePath, filename) => ipcRenderer.invoke(IPC.siteUploadFile, filePath, filename),
    publish: (input) => ipcRenderer.invoke(IPC.sitePublish, input),
    unpublish: (postId) => ipcRenderer.invoke(IPC.siteUnpublish, postId)
  },
  window: {
    minimize: () => ipcRenderer.invoke(IPC.windowMinimize),
    toggleMaximize: () => ipcRenderer.invoke(IPC.windowToggleMaximize),
    close: () => ipcRenderer.invoke(IPC.windowClose),
    isMaximized: () => ipcRenderer.invoke(IPC.windowIsMaximized),
    onMaximizedChanged: (listener) => {
      const handler = (_event: unknown, maximized: boolean): void => listener(maximized)
      ipcRenderer.on(IPC.windowMaximizedChanged, handler)
      return () => {
        ipcRenderer.off(IPC.windowMaximizedChanged, handler)
      }
    }
  },
  fonts: {
    list: () => ipcRenderer.invoke(IPC.fontsList),
    import: () => ipcRenderer.invoke(IPC.fontsImport),
    listCustom: () => ipcRenderer.invoke(IPC.fontsListCustom),
    openDir: () => ipcRenderer.invoke(IPC.fontsOpenDir)
  },
  skills: {
    list: () => ipcRenderer.invoke(IPC.skillsList),
    import: (paths) => ipcRenderer.invoke(IPC.skillsImport, paths),
    delete: (id) => ipcRenderer.invoke(IPC.skillsDelete, id),
    openDir: () => ipcRenderer.invoke(IPC.skillsOpenDir)
  },
  logs: {
    write: (level, module, message, meta) =>
      ipcRenderer.invoke(IPC.logsWrite, level, module, message, meta),
    path: () => ipcRenderer.invoke(IPC.logsPath),
    openDir: () => ipcRenderer.invoke(IPC.logsOpenDir)
  },
  files: {
    pathForFile: (file) => webUtils.getPathForFile(file)
  }
}

contextBridge.exposeInMainWorld('pressroom', api)
