export type PanelId =
  | 'assets'
  | 'pages'
  | 'submissions'
  | 'sources'
  | 'layers'
  | 'properties'
  | 'checks'
  | 'history'
  | 'preview'
  | 'agent'

export type DockId = 'left' | 'right' | 'bottom'
export type WorkspaceId = 'layout' | 'review' | 'agent' | 'export'

export interface LayoutState {
  workspace: WorkspaceId
  sizes: Record<DockId, number>
  visible: Record<PanelId, boolean>
  collapsed: Record<PanelId, boolean>
}

export const PANELS: { id: PanelId; title: string; dock: DockId }[] = [
  { id: 'assets', title: '素材', dock: 'left' },
  { id: 'pages', title: '页面', dock: 'left' },
  { id: 'submissions', title: '投稿', dock: 'left' },
  { id: 'sources', title: '来源引用', dock: 'left' },
  { id: 'layers', title: '图层', dock: 'right' },
  { id: 'properties', title: '属性', dock: 'right' },
  { id: 'checks', title: '检查', dock: 'right' },
  { id: 'history', title: '历史', dock: 'right' },
  { id: 'agent', title: 'Agent 时间线', dock: 'right' },
  { id: 'preview', title: '渲染预览', dock: 'bottom' }
]

export const PANEL_DOCK: Record<PanelId, DockId> = PANELS.reduce(
  (acc, panel) => ({ ...acc, [panel.id]: panel.dock }),
  {} as Record<PanelId, DockId>
)

export const WORKSPACES: Record<
  WorkspaceId,
  { label: string; panels: PanelId[]; sizes: Record<DockId, number> }
> = {
  layout: {
    label: '排版',
    panels: ['assets', 'pages', 'sources', 'layers', 'properties'],
    sizes: { left: 260, right: 300, bottom: 0 }
  },
  review: {
    label: '审校',
    panels: ['sources', 'checks', 'history', 'preview'],
    sizes: { left: 240, right: 320, bottom: 240 }
  },
  agent: {
    label: 'Agent 协作',
    panels: ['assets', 'submissions', 'agent', 'layers'],
    sizes: { left: 280, right: 340, bottom: 0 }
  },
  export: {
    label: '导出',
    panels: ['checks', 'preview'],
    sizes: { left: 0, right: 320, bottom: 300 }
  }
}

const STORAGE_KEY = 'pressroom.layout.v1'

export function defaultLayout(): LayoutState {
  const workspace = WORKSPACES.layout
  return {
    workspace: 'layout',
    sizes: { ...workspace.sizes },
    visible: toVisible(workspace.panels),
    collapsed: {
      assets: false,
      pages: false,
      submissions: false,
      sources: false,
      layers: false,
      properties: false,
      checks: false,
      history: false,
      preview: false,
      agent: false
    }
  }
}

function toVisible(panels: PanelId[]): Record<PanelId, boolean> {
  const visible = {} as Record<PanelId, boolean>
  for (const panel of PANELS) visible[panel.id] = panels.includes(panel.id)
  return visible
}

export function applyWorkspace(current: LayoutState, workspace: WorkspaceId): LayoutState {
  const preset = WORKSPACES[workspace]
  return {
    ...current,
    workspace,
    sizes: { ...preset.sizes },
    visible: toVisible(preset.panels),
    collapsed: { ...current.collapsed }
  }
}

export function loadLayout(): LayoutState {
  const fallback = defaultLayout()
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<LayoutState>
    return {
      workspace:
        parsed.workspace && parsed.workspace in WORKSPACES ? parsed.workspace : fallback.workspace,
      sizes: { ...fallback.sizes, ...parsed.sizes },
      visible: { ...fallback.visible, ...parsed.visible },
      collapsed: { ...fallback.collapsed, ...parsed.collapsed }
    }
  } catch {
    return fallback
  }
}

export function saveLayout(layout: LayoutState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout))
  } catch {
    // 本地存储不可用时忽略，布局只影响本次会话
  }
}
