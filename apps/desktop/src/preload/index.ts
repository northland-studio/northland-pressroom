import { contextBridge, ipcRenderer } from 'electron'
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
    previewHtml: (project) => ipcRenderer.invoke(IPC.projectPreviewHtml, project),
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
    clearApiKey: () => ipcRenderer.invoke(IPC.settingsClearApiKey)
  },
  agent: {
    start: (project, goal) => ipcRenderer.invoke(IPC.agentStart, project, goal),
    pause: () => ipcRenderer.invoke(IPC.agentPause),
    resume: (project) => ipcRenderer.invoke(IPC.agentResume, project),
    stop: () => ipcRenderer.invoke(IPC.agentStop),
    approve: (requestId, approved) => ipcRenderer.invoke(IPC.agentApprove, requestId, approved),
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
    searchSubmissions: (query) => ipcRenderer.invoke(IPC.siteSearchSubmissions, query),
    retrieveRag: (query, topK) => ipcRenderer.invoke(IPC.siteRetrieveRag, query, topK),
    uploadFile: (filePath, filename) => ipcRenderer.invoke(IPC.siteUploadFile, filePath, filename),
    publish: (input) => ipcRenderer.invoke(IPC.sitePublish, input),
    unpublish: (postId) => ipcRenderer.invoke(IPC.siteUnpublish, postId)
  }
}

contextBridge.exposeInMainWorld('pressroom', api)
