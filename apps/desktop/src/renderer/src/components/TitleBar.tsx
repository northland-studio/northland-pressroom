import { Copy, Minus, Settings, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { PANELS, WORKSPACES, type PanelId, type WorkspaceId } from '../lib/workspace'
import { useWorkbench } from '../store/workbench'
import RecentFilesDialog from './RecentFilesDialog'

interface MenuItem {
  label?: string
  shortcut?: string
  checked?: boolean
  disabled?: boolean
  separator?: boolean
  action?: () => void
}

interface Menu {
  id: string
  label: string
  items: () => MenuItem[]
}

function AppIcon(): JSX.Element {
  return (
    <svg className="app-icon" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#0049AD" />
      <path d="M9 23V9h4.2l5.6 8.3V9H23v14h-4.2l-5.6-8.3V23z" fill="#fff" />
      <path d="M32 0v9.5L22.5 0z" fill="#FF7A29" />
    </svg>
  )
}

export default function TitleBar(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const layout = useWorkbench((s) => s.layout)
  const theme = useWorkbench((s) => s.theme)
  const selection = useWorkbench((s) => s.selection)
  const agentRunning = useWorkbench((s) => s.agentRunning)
  const humanControl = useWorkbench((s) => s.humanControl)
  const newProject = useWorkbench((s) => s.newProject)
  const openProject = useWorkbench((s) => s.openProject)
  const saveProject = useWorkbench((s) => s.saveProject)
  const undoAction = useWorkbench((s) => s.undoAction)
  const redoAction = useWorkbench((s) => s.redoAction)
  const deleteSelected = useWorkbench((s) => s.deleteSelected)
  const addTextElement = useWorkbench((s) => s.addTextElement)
  const setTool = useWorkbench((s) => s.setTool)
  const runChecks = useWorkbench((s) => s.runChecks)
  const setWorkspace = useWorkbench((s) => s.setWorkspace)
  const resetLayout = useWorkbench((s) => s.resetLayout)
  const togglePanelVisible = useWorkbench((s) => s.togglePanelVisible)
  const toggleTheme = useWorkbench((s) => s.toggleTheme)
  const setZoom = useWorkbench((s) => s.setZoom)
  const zoom = useWorkbench((s) => s.zoom)
  const publishIssue = useWorkbench((s) => s.publishIssue)
  const unpublishIssue = useWorkbench((s) => s.unpublishIssue)
  const insertImagesFromDialog = useWorkbench((s) => s.insertImagesFromDialog)
  const setSettingsOpen = useWorkbench((s) => s.setSettingsOpen)

  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const [maximized, setMaximized] = useState(false)
  const [recentOpen, setRecentOpen] = useState(false)
  const barRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void window.pressroom.window.isMaximized().then(setMaximized)
    return window.pressroom.window.onMaximizedChanged(setMaximized)
  }, [])

  useEffect(() => {
    if (!openMenu) return
    const onPointerDown = (event: PointerEvent): void => {
      if (!barRef.current?.contains(event.target as Node)) setOpenMenu(null)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [openMenu])

  const exportFile = async (format: 'png' | 'pdf'): Promise<void> => {
    if (!project) return
    if (format === 'png') {
      const result = await window.pressroom.project.exportPng(project)
      if (!result) return
      useWorkbench
        .getState()
        .showToast(
          result.filePaths.length > 1
            ? `已导出 ${result.filePaths.length} 个文件`
            : `已导出 ${result.filePaths[0] ?? ''}`
        )
      return
    }
    const result = await window.pressroom.project.exportPdf(project)
    if (result) useWorkbench.getState().showToast(`已导出 ${result.filePath}`)
  }

  const call = (action: () => Promise<unknown> | void) => (): void => {
    void Promise.resolve(action()).catch((error: unknown) => {
      useWorkbench.getState().showToast((error as Error).message)
    })
    setOpenMenu(null)
  }

  const menus: Menu[] = [
    {
      id: 'file',
      label: '文件',
      items: () => [
        { label: '新建项目…', shortcut: 'Ctrl+N', action: call(() => newProject()) },
        { label: '打开项目…', shortcut: 'Ctrl+O', action: call(() => openProject()) },
        {
          label: '保存',
          shortcut: 'Ctrl+S',
          disabled: !project,
          action: call(() => saveProject())
        },
        {
          label: '近期打开…',
          action: () => {
            setRecentOpen(true)
            setOpenMenu(null)
          }
        },
        { separator: true },
        {
          label: '导出 PNG…',
          disabled: !project,
          action: call(() => exportFile('png'))
        },
        {
          label: '导出 PDF…',
          disabled: !project,
          action: call(() => exportFile('pdf'))
        },
        { separator: true },
        {
          label: project?.metadata.publishedPostId ? '重新发布' : '发布到 xuanjian.top…',
          disabled: !project,
          action: call(() => publishIssue())
        },
        {
          label: '下架',
          disabled: !project?.metadata.publishedPostId,
          action: call(() => unpublishIssue())
        },
        { separator: true },
        { label: '退出', action: call(() => window.pressroom.window.close()) }
      ]
    },
    {
      id: 'edit',
      label: '编辑',
      items: () => [
        { label: '撤销', shortcut: 'Ctrl+Z', action: call(undoAction) },
        { label: '重做', shortcut: 'Ctrl+Shift+Z', action: call(redoAction) },
        { separator: true },
        {
          label: '删除选中元素',
          shortcut: 'Delete',
          disabled: selection.length === 0,
          action: call(deleteSelected)
        },
        { separator: true },
        {
          label: '设置…',
          shortcut: 'Ctrl+,',
          action: call(() => setSettingsOpen(true))
        }
      ]
    },
    {
      id: 'layout',
      label: '版面',
      items: () => [
        { label: '定义区域', shortcut: 'R', action: call(() => setTool('region')) },
        { label: '添加文本框', shortcut: 'T', disabled: !project, action: call(addTextElement) },
        {
          label: '插入图片…',
          shortcut: 'Ctrl+I',
          disabled: !project,
          action: call(() => insertImagesFromDialog())
        },
        { separator: true },
        { label: '运行程序化检查', disabled: !project, action: call(() => runChecks()) }
      ]
    },
    {
      id: 'view',
      label: '视图',
      items: () => [
        ...(Object.keys(WORKSPACES) as WorkspaceId[]).map((id) => ({
          label: `工作区：${WORKSPACES[id].label}`,
          checked: layout.workspace === id,
          action: call(() => setWorkspace(id))
        })),
        { separator: true },
        ...PANELS.map((panel) => ({
          label: `面板：${panel.title}`,
          checked: layout.visible[panel.id],
          action: call(() => togglePanelVisible(panel.id as PanelId))
        })),
        { separator: true },
        { label: '重置工作区', action: call(resetLayout) },
        {
          label: theme === 'dark' ? '切换为浅色界面' : '切换为深色界面',
          action: call(toggleTheme)
        },
        { separator: true },
        { label: '缩放：适合窗口', action: call(() => setZoom(0.3)) },
        { label: '缩放：100%', action: call(() => setZoom(1)) },
        { label: '放大', shortcut: 'Ctrl++', action: call(() => setZoom(zoom * 1.25)) },
        { label: '缩小', shortcut: 'Ctrl+-', action: call(() => setZoom(zoom / 1.25)) }
      ]
    },
    {
      id: 'agent',
      label: 'Agent',
      items: () => [
        {
          label: '运行',
          disabled: !project || agentRunning,
          action: call(() => {
            if (!project) return
            useWorkbench.getState().setAgentRunning(true)
            return window.pressroom.agent.start(project, '完成本期周报排版')
          })
        },
        {
          label: '暂停',
          disabled: !agentRunning,
          action: call(() => window.pressroom.agent.pause())
        },
        {
          label: '人工接管',
          disabled: humanControl,
          action: call(() => {
            useWorkbench.getState().setHumanControl(true)
            return window.pressroom.agent.pause()
          })
        },
        {
          label: '继续',
          disabled: !humanControl || !project,
          action: call(() => {
            useWorkbench.getState().setHumanControl(false)
            useWorkbench.getState().setAgentRunning(true)
            return project ? window.pressroom.agent.resume(project) : undefined
          })
        },
        {
          label: '停止',
          disabled: !agentRunning,
          action: call(() => {
            useWorkbench.getState().setAgentRunning(false)
            return window.pressroom.agent.stop()
          })
        }
      ]
    },
    {
      id: 'window',
      label: '窗口',
      items: () => [
        { label: '最小化', action: call(() => window.pressroom.window.minimize()) },
        {
          label: maximized ? '还原' : '最大化',
          action: call(() => window.pressroom.window.toggleMaximize())
        },
        { separator: true },
        { label: '关闭', action: call(() => window.pressroom.window.close()) }
      ]
    },
    {
      id: 'help',
      label: '帮助',
      items: () => [
        {
          label: '关于 Northland Pressroom',
          action: call(() =>
            useWorkbench
              .getState()
              .showToast('Northland Pressroom · 北域工作室 · 人机协同 AI 智能出版工作台')
          )
        }
      ]
    }
  ]

  return (
    <header
      className="titlebar"
      ref={barRef}
      onDoubleClick={() => void window.pressroom.window.toggleMaximize()}
    >
      <AppIcon />
      <div className="app-name">
        Northland Pressroom<span>北域出版工坊</span>
      </div>

      <div className="menubar">
        {menus.map((menu) => (
          <div
            key={menu.id}
            className={`menu-root ${openMenu === menu.id ? 'open' : ''}`}
            onPointerEnter={() => {
              if (openMenu) setOpenMenu(menu.id)
            }}
          >
            <button
              className="menu-label"
              onClick={() => setOpenMenu(openMenu === menu.id ? null : menu.id)}
            >
              {menu.label}
            </button>
            {openMenu === menu.id && (
              <div className="menu-popup">
                {menu.items().map((item, index) =>
                  item.separator ? (
                    <div key={index} className="menu-sep" />
                  ) : (
                    <button
                      key={index}
                      className="menu-item"
                      disabled={item.disabled}
                      onClick={item.action}
                    >
                      <span>
                        {item.checked !== undefined && (
                          <span className="menu-check">{item.checked ? '✓' : ''}</span>
                        )}
                        {item.label}
                      </span>
                      {item.shortcut && <kbd>{item.shortcut}</kbd>}
                    </button>
                  )
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="spacer" />

      <div className="workspace-switcher">
        {(Object.keys(WORKSPACES) as WorkspaceId[]).map((id) => (
          <button
            key={id}
            className={layout.workspace === id ? 'active' : ''}
            onClick={() => setWorkspace(id)}
            title={`切换到「${WORKSPACES[id].label}」工作区`}
          >
            {WORKSPACES[id].label}
          </button>
        ))}
      </div>

      <div className="window-controls">
        <button className="gear-btn" title="设置" onClick={() => setSettingsOpen(true)}>
          <Settings size={14} />
        </button>
        <button title="最小化" onClick={() => void window.pressroom.window.minimize()}>
          <Minus size={14} />
        </button>
        <button
          title={maximized ? '还原' : '最大化'}
          onClick={() => void window.pressroom.window.toggleMaximize()}
        >
          {maximized ? <Copy size={12} /> : <Square size={12} />}
        </button>
        <button className="close" title="关闭" onClick={() => void window.pressroom.window.close()}>
          <X size={14} />
        </button>
      </div>

      {recentOpen && <RecentFilesDialog onClose={() => setRecentOpen(false)} />}
    </header>
  )
}
