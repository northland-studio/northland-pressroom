import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type AgentTimelineEvent, type PressroomApi } from '../shared/ipc'

const api: PressroomApi = {
  project: {
    create: (input) => ipcRenderer.invoke(IPC.projectCreate, input),
    open: () => ipcRenderer.invoke(IPC.projectOpen),
    openPath: (filePath) => ipcRenderer.invoke(IPC.projectOpenPath, filePath),
    save: (project, filePath) => ipcRenderer.invoke(IPC.projectSave, project, filePath),
    exportPng: (project) => ipcRenderer.invoke(IPC.projectExportPng, project),
    exportPdf: (project) => ipcRenderer.invoke(IPC.projectExportPdf, project)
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
  }
}

contextBridge.exposeInMainWorld('pressroom', api)
