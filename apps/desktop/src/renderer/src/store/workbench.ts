import { create } from 'zustand'
import {
  addElement,
  addRegion,
  canRedo,
  canUndo,
  deleteElement,
  deleteRegion,
  moveElement,
  redo,
  resizeElement,
  undo,
  updateElement,
  updateRegion,
  type OperationResult,
  type PublicationElement,
  type PublicationProject,
  type PublicationRegion,
  type RegionType
} from '@pressroom/publication-schema'
import { createId, nowIso } from '@pressroom/shared'
import type { SiteUser, Submission } from '@pressroom/site-xuanjian'
import type { AgentTimelineEvent } from '../../../shared/ipc'

export type LeftTab = 'assets' | 'submissions' | 'images' | 'templates' | 'sources'
export type BottomTab = 'layers' | 'pages' | 'properties' | 'checks' | 'history' | 'preview'
export type Theme = 'light' | 'dark'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

interface WorkbenchState {
  project: PublicationProject | null
  filePath: string | null
  dirty: boolean
  selection: string[]
  selectedRegionId: string | null
  theme: Theme
  leftTab: LeftTab
  bottomTab: BottomTab
  debugMode: boolean
  humanControl: boolean
  agentEvents: AgentTimelineEvent[]
  toast: string | null
  regionDraftType: RegionType
  siteUser: SiteUser | null
  submissions: Submission[]
  siteBusy: boolean
  hasApiKey: boolean
  agentRunning: boolean

  setTheme: (theme: Theme) => void
  toggleTheme: () => void
  setLeftTab: (tab: LeftTab) => void
  setBottomTab: (tab: BottomTab) => void
  setDebugMode: (on: boolean) => void
  setHumanControl: (on: boolean) => void
  setRegionDraftType: (type: RegionType) => void
  showToast: (message: string) => void
  pushAgentEvent: (event: AgentTimelineEvent) => void

  refreshSiteUser: () => Promise<void>
  loginSite: () => Promise<void>
  logoutSite: () => Promise<void>
  loadSubmissions: (keyword?: string) => Promise<void>
  runChecks: () => Promise<void>
  publishIssue: () => Promise<void>
  unpublishIssue: () => Promise<void>
  applyAgentProject: (project: PublicationProject) => void
  loadProviderConfig: () => Promise<void>
  saveApiKey: (apiKey: string) => Promise<void>
  setAgentRunning: (running: boolean) => void

  apply: (result: OperationResult) => boolean
  newProject: () => Promise<void>
  openProject: () => Promise<void>
  openProjectPath: (filePath: string) => Promise<void>
  saveProject: () => Promise<void>

  select: (elementIds: string[], regionId?: string | null) => void
  createRegion: (box: Box) => void
  setRegionType: (regionId: string, type: RegionType) => void
  toggleRegionLock: (regionId: string) => void
  deleteSelectedRegion: () => void
  addTextElement: () => void
  moveElementTo: (elementId: string, x: number, y: number) => void
  resizeElementTo: (elementId: string, width: number, height: number) => void
  updateElementContent: (elementId: string, content: string) => void
  deleteSelected: () => void
  undoAction: () => void
  redoAction: () => void
}

let toastTimer: ReturnType<typeof setTimeout> | null = null

export const useWorkbench = create<WorkbenchState>((set, get) => ({
  project: null,
  filePath: null,
  dirty: false,
  selection: [],
  selectedRegionId: null,
  theme: 'light',
  leftTab: 'assets',
  bottomTab: 'layers',
  debugMode: false,
  humanControl: false,
  agentEvents: [],
  toast: null,
  regionDraftType: 'agent_workspace',
  siteUser: null,
  submissions: [],
  siteBusy: false,
  hasApiKey: false,
  agentRunning: false,

  setTheme: (theme) => {
    document.documentElement.dataset['theme'] = theme
    set({ theme })
  },
  toggleTheme: () => get().setTheme(get().theme === 'light' ? 'dark' : 'light'),
  setLeftTab: (leftTab) => set({ leftTab }),
  setBottomTab: (bottomTab) => set({ bottomTab }),
  setDebugMode: (debugMode) => set({ debugMode }),
  setHumanControl: (humanControl) => set({ humanControl }),
  setRegionDraftType: (regionDraftType) => set({ regionDraftType }),

  showToast: (message) => {
    if (toastTimer) clearTimeout(toastTimer)
    set({ toast: message })
    toastTimer = setTimeout(() => set({ toast: null }), 2400)
  },

  pushAgentEvent: (event) => set({ agentEvents: [...get().agentEvents, event] }),

  refreshSiteUser: async () => {
    try {
      set({ siteUser: await window.pressroom.site.getUser() })
    } catch {
      set({ siteUser: null })
    }
  },

  loginSite: async () => {
    set({ siteBusy: true })
    try {
      const user = await window.pressroom.site.login()
      set({ siteUser: user })
      get().showToast(`已登录：${user.nickname}`)
    } catch (error) {
      get().showToast((error as Error).message)
    } finally {
      set({ siteBusy: false })
    }
  },

  logoutSite: async () => {
    await window.pressroom.site.logout()
    set({ siteUser: null, submissions: [] })
  },

  runChecks: async () => {
    const { project } = get()
    if (!project) return
    try {
      const checks = await window.pressroom.checks.runProgrammatic(project)
      set({ project: { ...project, checks }, dirty: true })
      get().showToast(`程序化检查完成：${checks.length} 条`)
    } catch (error) {
      get().showToast((error as Error).message)
    }
  },

  publishIssue: async () => {
    const { project } = get()
    if (!project) return
    if (!window.confirm('确认发布到 xuanjian.top？将重新渲染整版 PNG 并创建日报帖。')) return
    set({ siteBusy: true })
    try {
      const result = await window.pressroom.publish.issue(project)
      if (result.blockingChecks.length > 0) {
        set({ project: { ...project, checks: result.blockingChecks }, dirty: true })
        get().showToast(`存在 ${result.blockingChecks.length} 个阻断性检查项，无法发布`)
        return
      }
      set({
        project: {
          ...project,
          metadata: {
            ...project.metadata,
            status: 'published',
            publishedPostId: result.postId,
            publishedAt: nowIso(),
            publishedImageUrl: result.imageUrl
          },
          checks: []
        },
        dirty: true
      })
      get().showToast(`已发布：postId ${result.postId}`)
    } catch (error) {
      get().showToast((error as Error).message)
    } finally {
      set({ siteBusy: false })
    }
  },

  unpublishIssue: async () => {
    const { project } = get()
    const postId = project?.metadata.publishedPostId
    if (!project || !postId) return
    if (!window.confirm(`确认下架？站点会物理删除帖子 ${postId}，此操作不可撤销。`)) return
    set({ siteBusy: true })
    try {
      await window.pressroom.publish.unpublish(postId)
      set({
        project: {
          ...project,
          metadata: {
            ...project.metadata,
            status: 'unpublished',
            publishedPostId: undefined,
            publishedAt: undefined,
            publishedImageUrl: undefined
          }
        },
        dirty: true
      })
      get().showToast('已下架')
    } catch (error) {
      get().showToast((error as Error).message)
    } finally {
      set({ siteBusy: false })
    }
  },

  loadSubmissions: async (keyword) => {
    set({ siteBusy: true })
    try {
      const page = await window.pressroom.site.searchSubmissions({
        q: keyword,
        status: 'submitted',
        limit: 20,
        sort: 'latest'
      })
      set({ submissions: page.items })
    } catch (error) {
      get().showToast((error as Error).message)
    } finally {
      set({ siteBusy: false })
    }
  },

  apply: (result) => {
    if (!result.changed) {
      if (result.reason) get().showToast(result.reason)
      return false
    }
    set({ project: result.project, dirty: true })
    return true
  },

  newProject: async () => {
    const created = await window.pressroom.project.create({
      publicationType: 'xuanjian-weekly',
      title: '玄剑周报',
      issue: 'issue-001'
    })
    if (!created) return
    set({
      project: created.project,
      filePath: created.filePath,
      dirty: false,
      selection: [],
      selectedRegionId: null,
      agentEvents: []
    })
  },

  openProject: async () => {
    const opened = await window.pressroom.project.open()
    if (!opened) return
    set({
      project: opened.project,
      filePath: opened.filePath,
      dirty: false,
      selection: [],
      selectedRegionId: null,
      agentEvents: []
    })
  },

  openProjectPath: async (filePath) => {
    const opened = await window.pressroom.project.openPath(filePath)
    set({
      project: opened.project,
      filePath: opened.filePath,
      dirty: false,
      selection: [],
      selectedRegionId: null,
      agentEvents: []
    })
  },

  saveProject: async () => {
    const { project, filePath } = get()
    if (!project) return
    const saved = await window.pressroom.project.save(project, filePath ?? undefined)
    if (!saved) return
    set({ filePath: saved.filePath, dirty: false })
    get().showToast('已保存')
  },

  select: (selection, regionId = null) => set({ selection, selectedRegionId: regionId }),

  createRegion: (box) => {
    const { project, regionDraftType } = get()
    if (!project) return
    const region: PublicationRegion = {
      id: createId('reg'),
      type: regionDraftType,
      name: `${regionDraftType} ${project.regions.length + 1}`,
      x: Math.round(box.x),
      y: Math.round(box.y),
      width: Math.round(box.width),
      height: Math.round(box.height),
      locked: false
    }
    get().apply(addRegion(project, region, 'manual'))
    set({ selectedRegionId: region.id, selection: [] })
  },

  setRegionType: (regionId, type) => {
    const { project } = get()
    if (!project) return
    get().apply(updateRegion(project, regionId, { type }, 'manual'))
  },

  toggleRegionLock: (regionId) => {
    const { project } = get()
    if (!project) return
    const region = project.regions.find((r) => r.id === regionId)
    if (!region) return
    get().apply(updateRegion(project, regionId, { locked: !region.locked }, 'manual'))
  },

  deleteSelectedRegion: () => {
    const { project, selectedRegionId } = get()
    if (!project || !selectedRegionId) return
    if (get().apply(deleteRegion(project, selectedRegionId, 'manual'))) {
      set({ selectedRegionId: null })
    }
  },

  addTextElement: () => {
    const { project, selectedRegionId } = get()
    if (!project) return
    const region = project.regions.find((r) => r.id === selectedRegionId)
    const element: PublicationElement = {
      id: createId('el'),
      type: 'Text',
      x: region ? region.x + 16 : 40,
      y: region ? region.y + 16 : 40,
      width: 320,
      height: 48,
      rotation: 0,
      zIndex: project.elements.length + 1,
      visible: true,
      locked: false,
      content: '双击编辑文字',
      style: { fontSize: 28, fontWeight: 700, color: '#0A1B33' },
      regionId: region?.id ?? null,
      sourceRef: null
    }
    if (get().apply(addElement(project, element, 'manual'))) {
      set({ selection: [element.id] })
    }
  },

  moveElementTo: (elementId, x, y) => {
    const { project } = get()
    if (!project) return
    get().apply(moveElement(project, elementId, Math.round(x), Math.round(y), 'manual'))
  },

  resizeElementTo: (elementId, width, height) => {
    const { project } = get()
    if (!project) return
    get().apply(resizeElement(project, elementId, Math.round(width), Math.round(height), 'manual'))
  },

  updateElementContent: (elementId, content) => {
    const { project } = get()
    if (!project) return
    get().apply(updateElement(project, elementId, { content }, 'manual'))
  },

  deleteSelected: () => {
    const { project, selection } = get()
    if (!project) return
    let next = project
    for (const id of selection) {
      next = deleteElement(next, id, 'manual').project
    }
    set({ project: next, dirty: true, selection: [] })
  },

  undoAction: () => {
    const { project } = get()
    if (!project || !canUndo(project)) return
    get().apply(undo(project))
  },

  applyAgentProject: (project) => set({ project, dirty: true }),

  loadProviderConfig: async () => {
    try {
      const config = await window.pressroom.settings.getProviderConfig()
      set({ hasApiKey: config.hasApiKey })
    } catch {
      set({ hasApiKey: false })
    }
  },

  saveApiKey: async (apiKey) => {
    try {
      await window.pressroom.settings.setApiKey(apiKey)
      set({ hasApiKey: true })
      get().showToast('API Key 已存入系统凭据管理器')
    } catch (error) {
      get().showToast((error as Error).message)
    }
  },

  setAgentRunning: (agentRunning) => set({ agentRunning }),

  redoAction: () => {
    const { project } = get()
    if (!project || !canRedo(project)) return
    get().apply(redo(project))
  }
}))
