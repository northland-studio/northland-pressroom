import { create } from 'zustand'
import {
  addElement,
  addPage,
  addRegion,
  canRedo,
  canUndo,
  deleteElement,
  deletePage,
  deleteRegion,
  duplicatePage,
  getPage,
  moveElement,
  redo,
  renamePage,
  resizeElement,
  undo,
  updateElement,
  updateRegion,
  type OperationResult,
  type PublicationElement,
  type PublicationMetadata,
  type PublicationPage,
  type PublicationProject,
  type PublicationRegion,
  type RegionType
} from '@pressroom/publication-schema'
import { createId, nowIso } from '@pressroom/shared'
import type { AgentSkill } from '@pressroom/agent-core'
import type { SiteUser, Submission } from '@pressroom/site-xuanjian'
import type { AgentTimelineEvent, ImportedImage } from '../../../shared/ipc'
import { DEFAULT_SETTINGS, type AppSettings } from '../../../shared/settings'
import {
  applyWorkspace,
  defaultLayout,
  loadLayout,
  saveLayout,
  type DockId,
  type LayoutState,
  type PanelId,
  type WorkspaceId
} from '../lib/workspace'

export type LeftTab = 'assets' | 'submissions' | 'images' | 'templates' | 'sources'
export type BottomTab = 'layers' | 'pages' | 'properties' | 'checks' | 'history' | 'preview'
export type Theme = 'light' | 'dark'
export type Tool = 'select' | 'text' | 'image' | 'rect' | 'line' | 'region'
export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** 当前活动页：activePageId 失效时回落到第一页 */
export function activePageOf(
  project: PublicationProject | null,
  activePageId: string | null
): PublicationPage | null {
  if (!project) return null
  return getPage(project, activePageId ?? undefined) ?? project.pages[0] ?? null
}

interface WorkbenchState {
  project: PublicationProject | null
  filePath: string | null
  dirty: boolean
  selection: string[]
  selectedRegionId: string | null
  activePageId: string | null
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
  settings: AppSettings
  settingsOpen: boolean
  skills: AgentSkill[]
  skillsDir: string
  agentRunning: boolean
  tool: Tool
  zoom: number
  layout: LayoutState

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
  clearApiKey: () => Promise<void>
  loadSettings: () => Promise<void>
  loadSkills: () => Promise<void>
  saveSettings: (patch: Partial<AppSettings>) => Promise<void>
  resetSettings: () => Promise<void>
  setSettingsOpen: (open: boolean) => void
  setAgentRunning: (running: boolean) => void
  setTool: (tool: Tool) => void
  setZoom: (zoom: number) => void
  setWorkspace: (workspace: WorkspaceId) => void
  setDockSize: (dock: DockId, size: number) => void
  togglePanelCollapse: (panel: PanelId) => void
  togglePanelVisible: (panel: PanelId) => void
  resetLayout: () => void
  alignSelected: (mode: AlignMode) => void

  apply: (result: OperationResult) => boolean
  newProject: () => Promise<void>
  newProjectOpen: boolean
  setNewProjectOpen: (open: boolean) => void
  createProject: (input: {
    title: string
    issue?: string
    canvas: { width: number; height: number; unit: 'px' | 'mm'; dpi?: number }
  }) => Promise<void>
  importBackground: () => Promise<void>
  setBackgroundOpacity: (opacity: number) => void
  removeBackground: () => void
  openProject: () => Promise<void>
  openProjectPath: (filePath: string) => Promise<void>
  saveProject: () => Promise<void>

  setActivePage: (pageId: string) => void
  addPage: () => void
  duplicatePage: (pageId: string) => void
  deletePage: (pageId: string) => void
  renamePage: (pageId: string, name: string) => void

  select: (elementIds: string[], regionId?: string | null) => void
  createRegion: (box: Box) => void
  setRegionType: (regionId: string, type: RegionType) => void
  toggleRegionLock: (regionId: string) => void
  deleteSelectedRegion: () => void
  addTextElement: () => void
  createElementAt: (type: 'Text' | 'Image' | 'Shape' | 'Divider', box: Box) => void
  insertImages: (images: ImportedImage[]) => void
  insertImagesFromDialog: () => Promise<void>
  insertImagesFromPaths: (paths: string[]) => Promise<void>
  pasteImageFromClipboard: () => Promise<void>
  updateMetadata: (patch: Partial<PublicationMetadata>) => void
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
  activePageId: null,
  theme: 'dark',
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
  settings: DEFAULT_SETTINGS,
  settingsOpen: false,
  skills: [],
  skillsDir: '',
  agentRunning: false,
  tool: 'select',
  zoom: 0.3,
  layout: loadLayout(),
  newProjectOpen: false,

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
    const { activePageId } = get()
    set({
      project: result.project,
      dirty: true,
      // 活动页可能已被删除：回落到第一页
      activePageId: getPage(result.project, activePageId ?? undefined)?.id ?? null
    })
    return true
  },

  newProject: async () => {
    set({ newProjectOpen: true })
  },

  setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),

  createProject: async (input) => {
    const created = await window.pressroom.project.create({
      publicationType: 'xuanjian-weekly',
      title: input.title,
      issue: input.issue,
      canvas: input.canvas
    })
    if (!created) return
    set({
      project: created.project,
      filePath: created.filePath,
      dirty: false,
      selection: [],
      selectedRegionId: null,
      activePageId: created.project.pages[0]?.id ?? null,
      agentEvents: [],
      newProjectOpen: false
    })
  },

  importBackground: async () => {
    const { project, filePath, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page) return
    try {
      const imported = await window.pressroom.project.importBackground(filePath)
      if (!imported) return
      set({
        project: {
          ...project,
          pages: project.pages.map((item) =>
            item.id === page.id
              ? {
                  ...item,
                  background: {
                    id: createId('bg'),
                    uri: imported.uri,
                    width: imported.width,
                    height: imported.height,
                    opacity: 1
                  }
                }
              : item
          )
        },
        dirty: true
      })
      get().showToast(`已导入底图：${imported.name}`)
    } catch (error) {
      get().showToast((error as Error).message)
    }
  },

  setBackgroundOpacity: (opacity) => {
    const { project, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page?.background) return
    set({
      project: {
        ...project,
        pages: project.pages.map((item) =>
          item.id === page.id && item.background
            ? { ...item, background: { ...item.background, opacity } }
            : item
        )
      },
      dirty: true
    })
  },

  removeBackground: () => {
    const { project, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page?.background) return
    set({
      project: {
        ...project,
        pages: project.pages.map((item) =>
          item.id === page.id ? { ...item, background: undefined } : item
        )
      },
      dirty: true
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
      activePageId: opened.project.pages[0]?.id ?? null,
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
      activePageId: opened.project.pages[0]?.id ?? null,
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

  setActivePage: (pageId) => {
    const { project } = get()
    if (!project || !getPage(project, pageId)) return
    set({ activePageId: pageId, selection: [], selectedRegionId: null })
  },

  addPage: () => {
    const { project } = get()
    if (!project) return
    const result = addPage(project, undefined, 'manual')
    if (!get().apply(result)) return
    const created = result.project.pages[result.project.pages.length - 1]
    if (created) set({ activePageId: created.id, selection: [], selectedRegionId: null })
  },

  duplicatePage: (pageId) => {
    const { project } = get()
    if (!project) return
    const result = duplicatePage(project, pageId, 'manual')
    if (!get().apply(result)) return
    const index = project.pages.findIndex((page) => page.id === pageId)
    const copy = result.project.pages[index + 1]
    if (copy) set({ activePageId: copy.id, selection: [], selectedRegionId: null })
  },

  deletePage: (pageId) => {
    const { project } = get()
    if (!project) return
    get().apply(deletePage(project, pageId, 'manual'))
  },

  renamePage: (pageId, name) => {
    const { project } = get()
    if (!project) return
    get().apply(renamePage(project, pageId, name, 'manual'))
  },

  select: (selection, regionId = null) => set({ selection, selectedRegionId: regionId }),

  createRegion: (box) => {
    const { project, regionDraftType, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page) return
    const region: PublicationRegion = {
      id: createId('reg'),
      type: regionDraftType,
      name: `${regionDraftType} ${page.regions.length + 1}`,
      x: Math.round(box.x),
      y: Math.round(box.y),
      width: Math.round(box.width),
      height: Math.round(box.height),
      locked: false
    }
    get().apply(addRegion(project, region, 'manual', page.id))
    set({ selectedRegionId: region.id, selection: [] })
  },

  setRegionType: (regionId, type) => {
    const { project, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page) return
    get().apply(updateRegion(project, regionId, { type }, 'manual', page.id))
  },

  toggleRegionLock: (regionId) => {
    const { project, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page) return
    const region = page.regions.find((r) => r.id === regionId)
    if (!region) return
    get().apply(updateRegion(project, regionId, { locked: !region.locked }, 'manual', page.id))
  },

  deleteSelectedRegion: () => {
    const { project, selectedRegionId, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page || !selectedRegionId) return
    if (get().apply(deleteRegion(project, selectedRegionId, 'manual', page.id))) {
      set({ selectedRegionId: null })
    }
  },

  addTextElement: () => {
    const { project, selectedRegionId, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page) return
    const region = page.regions.find((r) => r.id === selectedRegionId)
    const element: PublicationElement = {
      id: createId('el'),
      type: 'Text',
      x: region ? region.x + 16 : 40,
      y: region ? region.y + 16 : 40,
      width: 320,
      height: 48,
      rotation: 0,
      zIndex: page.elements.length + 1,
      visible: true,
      locked: false,
      content: '双击编辑文字',
      style: { fontSize: 28, fontWeight: 700, color: '#0A1B33' },
      regionId: region?.id ?? null,
      sourceRef: null
    }
    if (get().apply(addElement(project, element, 'manual', page.id))) {
      set({ selection: [element.id] })
    }
  },

  createElementAt: (type, box) => {
    const { project, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page) return
    const region =
      page.regions.find(
        (r) => box.x >= r.x && box.y >= r.y && box.x <= r.x + r.width && box.y <= r.y + r.height
      ) ?? null

    const defaults: Record<typeof type, { content: string; style: PublicationElement['style'] }> = {
      Text: { content: '文本', style: { fontSize: 28, color: '#0A1B33' } },
      Image: { content: '', style: { objectFit: 'cover' } },
      Shape: {
        content: '',
        style: { backgroundColor: '#E8F0FB', borderColor: '#0049AD', borderWidth: 2 }
      },
      Divider: { content: '', style: { borderColor: '#0A1B33', borderWidth: 2 } }
    }

    const element: PublicationElement = {
      id: createId('el'),
      type,
      x: Math.round(box.x),
      y: Math.round(box.y),
      width: Math.max(8, Math.round(box.width)),
      height: Math.max(type === 'Divider' ? 4 : 8, Math.round(box.height)),
      rotation: 0,
      zIndex: page.elements.length + 1,
      visible: true,
      locked: false,
      content: defaults[type].content,
      style: defaults[type].style,
      regionId: region?.id ?? null,
      sourceRef: null
    }
    if (get().apply(addElement(project, element, 'manual', page.id))) {
      set({ selection: [element.id], selectedRegionId: region?.id ?? null })
    }
  },

  /** Office 式插入图片：按选中区域（否则按页面 80% 区域）等比适配并居中 */
  insertImages: (images) => {
    const { project, activePageId, selectedRegionId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page || images.length === 0) return

    const region = page.regions.find((item) => item.id === selectedRegionId) ?? null
    const box = region ?? {
      x: Math.round(page.canvas.width * 0.1),
      y: Math.round(page.canvas.height * 0.1),
      width: Math.round(page.canvas.width * 0.8),
      height: Math.round(page.canvas.height * 0.8)
    }

    let next = project
    const created: string[] = []
    images.forEach((image, index) => {
      const scale = Math.min(1, box.width / image.width, box.height / image.height)
      const width = Math.max(8, Math.round(image.width * scale))
      const height = Math.max(8, Math.round(image.height * scale))
      const offset = index * 40
      const element: PublicationElement = {
        id: createId('el'),
        type: 'Image',
        x: Math.round(box.x + (box.width - width) / 2) + offset,
        y: Math.round(box.y + (box.height - height) / 2) + offset,
        width,
        height,
        rotation: 0,
        zIndex: page.elements.length + 1 + index,
        visible: true,
        locked: false,
        content: image.uri,
        style: { objectFit: 'cover' },
        regionId: region?.id ?? null,
        sourceRef: null
      }
      next = {
        ...next,
        assets: [
          ...next.assets,
          {
            id: createId('asset'),
            type: 'image',
            name: image.name,
            uri: image.uri,
            width: image.width,
            height: image.height
          }
        ]
      }
      next = addElement(next, element, 'manual', page.id).project
      created.push(element.id)
    })

    set({ project: next, dirty: true, selection: created })
    get().showToast(`已插入 ${images.length} 张图片`)
  },

  insertImagesFromDialog: async () => {
    const { filePath } = get()
    try {
      const imported = await window.pressroom.project.insertImages(filePath)
      if (imported && imported.length > 0) get().insertImages(imported)
    } catch (error) {
      get().showToast((error as Error).message)
    }
  },

  insertImagesFromPaths: async (paths) => {
    const { filePath } = get()
    if (paths.length === 0) return
    try {
      const imported = await window.pressroom.project.importImagePaths(filePath, paths)
      if (imported.length > 0) get().insertImages(imported)
    } catch (error) {
      get().showToast((error as Error).message)
    }
  },

  pasteImageFromClipboard: async () => {
    const { filePath } = get()
    try {
      const imported = await window.pressroom.project.pasteImage(filePath)
      if (imported) get().insertImages([imported])
    } catch (error) {
      get().showToast((error as Error).message)
    }
  },

  /** 刊物元数据（标题/期号/出版日期等）不进入版面历史，直接改写 */
  updateMetadata: (patch) => {
    const { project } = get()
    if (!project) return
    set({ project: { ...project, metadata: { ...project.metadata, ...patch } }, dirty: true })
  },

  moveElementTo: (elementId, x, y) => {
    const { project, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page) return
    get().apply(moveElement(project, elementId, Math.round(x), Math.round(y), 'manual', page.id))
  },

  resizeElementTo: (elementId, width, height) => {
    const { project, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page) return
    get().apply(
      resizeElement(project, elementId, Math.round(width), Math.round(height), 'manual', page.id)
    )
  },

  updateElementContent: (elementId, content) => {
    const { project, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page) return
    get().apply(updateElement(project, elementId, { content }, 'manual', page.id))
  },

  deleteSelected: () => {
    const { project, selection, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page) return
    let next = project
    for (const id of selection) {
      next = deleteElement(next, id, 'manual', page.id).project
    }
    set({ project: next, dirty: true, selection: [] })
  },

  undoAction: () => {
    const { project } = get()
    if (!project || !canUndo(project)) return
    get().apply(undo(project))
  },

  applyAgentProject: (project) => {
    const { activePageId } = get()
    set({
      project,
      dirty: true,
      activePageId: getPage(project, activePageId ?? undefined)?.id ?? null
    })
  },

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

  clearApiKey: async () => {
    try {
      await window.pressroom.settings.clearApiKey()
      set({ hasApiKey: false })
      get().showToast('已清除 API Key')
    } catch (error) {
      get().showToast((error as Error).message)
    }
  },

  loadSettings: async () => {
    try {
      const settings = await window.pressroom.settings.get()
      set({ settings })
      get().setTheme(settings.ui.theme)
    } catch {
      set({ settings: DEFAULT_SETTINGS })
    }
  },

  loadSkills: async () => {
    try {
      const { skills, dir } = await window.pressroom.skills.list()
      set({ skills, skillsDir: dir })
    } catch {
      set({ skills: [], skillsDir: '' })
    }
  },

  saveSettings: async (patch) => {
    try {
      const settings = await window.pressroom.settings.set(patch)
      set({ settings })
      get().setTheme(settings.ui.theme)
      get().showToast('设置已保存')
    } catch (error) {
      get().showToast((error as Error).message)
    }
  },

  resetSettings: async () => {
    try {
      const settings = await window.pressroom.settings.reset()
      set({ settings })
      get().setTheme(settings.ui.theme)
      get().showToast('已恢复默认设置')
    } catch (error) {
      get().showToast((error as Error).message)
    }
  },

  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),

  setAgentRunning: (agentRunning) => set({ agentRunning }),

  setTool: (tool) => set({ tool }),

  setZoom: (zoom) => set({ zoom: Math.min(Math.max(zoom, 0.05), 4) }),

  setWorkspace: (workspace) => set({ layout: applyWorkspace(get().layout, workspace) }),

  setDockSize: (dock, size) => {
    const { layout } = get()
    const clamped = Math.min(
      Math.max(size, dock === 'bottom' ? 0 : 160),
      dock === 'bottom' ? 640 : 640
    )
    set({ layout: { ...layout, sizes: { ...layout.sizes, [dock]: clamped } } })
  },

  togglePanelCollapse: (panel) => {
    const { layout } = get()
    set({
      layout: { ...layout, collapsed: { ...layout.collapsed, [panel]: !layout.collapsed[panel] } }
    })
  },

  togglePanelVisible: (panel) => {
    const { layout } = get()
    set({
      layout: { ...layout, visible: { ...layout.visible, [panel]: !layout.visible[panel] } }
    })
  },

  resetLayout: () => set({ layout: defaultLayout() }),

  alignSelected: (mode) => {
    const { project, selection, activePageId } = get()
    const page = activePageOf(project, activePageId)
    if (!project || !page || selection.length < 2) return
    const members = page.elements.filter((element) => selection.includes(element.id))
    if (members.length < 2) return

    const minX = Math.min(...members.map((m) => m.x))
    const maxX = Math.max(...members.map((m) => m.x + m.width))
    const minY = Math.min(...members.map((m) => m.y))
    const maxY = Math.max(...members.map((m) => m.y + m.height))

    let next = project
    for (const member of members) {
      let x = member.x
      let y = member.y
      if (mode === 'left') x = minX
      if (mode === 'center') x = Math.round((minX + maxX) / 2 - member.width / 2)
      if (mode === 'right') x = maxX - member.width
      if (mode === 'top') y = minY
      if (mode === 'middle') y = Math.round((minY + maxY) / 2 - member.height / 2)
      if (mode === 'bottom') y = maxY - member.height
      next = moveElement(next, member.id, x, y, 'manual', page.id).project
    }
    set({ project: next, dirty: true })
  },

  redoAction: () => {
    const { project } = get()
    if (!project || !canRedo(project)) return
    get().apply(redo(project))
  }
}))

/** 布局变更持久化，保证下次打开保持用户的工作区 */
let lastLayout = useWorkbench.getState().layout
useWorkbench.subscribe((state) => {
  if (state.layout !== lastLayout) {
    lastLayout = state.layout
    saveLayout(state.layout)
  }
})

/** 初始化主题（默认深色） */
document.documentElement.dataset['theme'] = useWorkbench.getState().theme
