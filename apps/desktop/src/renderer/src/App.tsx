import { useEffect } from 'react'
import CanvasView from './components/CanvasView'
import ControlBar from './components/ControlBar'
import Dock from './components/Dock'
import NewProjectDialog from './components/NewProjectDialog'
import SettingsDialog from './components/SettingsDialog'
import Splitter from './components/Splitter'
import StatusBar from './components/StatusBar'
import TitleBar from './components/TitleBar'
import ToolPalette from './components/ToolPalette'
import { PANELS, type PanelId } from './lib/workspace'
import { loadCustomFonts } from './lib/fonts'
import AgentPanel from './panels/AgentPanel'
import AssetsPanel from './panels/AssetsPanel'
import ChecksPanel from './panels/ChecksPanel'
import HistoryPanel from './panels/HistoryPanel'
import LayersPanel from './panels/LayersPanel'
import PagesPanel from './panels/PagesPanel'
import PreviewPanel from './panels/PreviewPanel'
import PropertiesPanel from './panels/PropertiesPanel'
import SourcesPanel from './panels/SourcesPanel'
import SubmissionsPanel from './panels/SubmissionsPanel'
import { useWorkbench } from './store/workbench'

function renderPanel(id: PanelId): JSX.Element {
  switch (id) {
    case 'assets':
      return <AssetsPanel />
    case 'pages':
      return <PagesPanel />
    case 'submissions':
      return <SubmissionsPanel />
    case 'sources':
      return <SourcesPanel />
    case 'layers':
      return <LayersPanel />
    case 'properties':
      return <PropertiesPanel />
    case 'checks':
      return <ChecksPanel />
    case 'history':
      return <HistoryPanel />
    case 'preview':
      return <PreviewPanel />
    case 'agent':
      return <AgentPanel />
  }
}

export default function App(): JSX.Element {
  const toast = useWorkbench((s) => s.toast)
  const layout = useWorkbench((s) => s.layout)
  const applyAgentProject = useWorkbench((s) => s.applyAgentProject)
  const loadSettings = useWorkbench((s) => s.loadSettings)
  const loadProviderConfig = useWorkbench((s) => s.loadProviderConfig)
  const refreshSiteUser = useWorkbench((s) => s.refreshSiteUser)

  useEffect(() => {
    return window.pressroom.project.onUpdated(applyAgentProject)
  }, [applyAgentProject])

  // 启动时读取设置、模型 Key 状态与站点登录态
  useEffect(() => {
    void loadSettings()
    void loadProviderConfig()
    void refreshSiteUser()
    void loadCustomFonts()
  }, [loadSettings, loadProviderConfig, refreshSiteUser])

  // 全局快捷键
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const state = useWorkbench.getState()
      const target = event.target as HTMLElement | null
      const typing = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
      const mod = event.ctrlKey || event.metaKey

      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void state.saveProject()
        return
      }
      if (mod && event.key.toLowerCase() === 'z' && !typing) {
        event.preventDefault()
        if (event.shiftKey) state.redoAction()
        else state.undoAction()
        return
      }
      if (mod && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        void state.newProject()
        return
      }
      if (mod && event.key.toLowerCase() === 'o') {
        event.preventDefault()
        void state.openProject()
        return
      }
      if (mod && event.key === ',') {
        event.preventDefault()
        state.setSettingsOpen(true)
        return
      }
      if (!typing && !mod) {
        if (event.key.toLowerCase() === 'v') state.setTool('select')
        if (event.key.toLowerCase() === 't') state.setTool('text')
        if (event.key.toLowerCase() === 'f') state.setTool('image')
        if (event.key.toLowerCase() === 'm') state.setTool('rect')
        if (event.key.toLowerCase() === 'r') state.setTool('region')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const hasDock = (dock: 'left' | 'right' | 'bottom'): boolean =>
    PANELS.some((panel) => panel.dock === dock && layout.visible[panel.id])

  return (
    <div className="app">
      <TitleBar />
      <ControlBar />

      <div className="app-main">
        <div className="app-body">
          <ToolPalette />

          {hasDock('left') && (
            <>
              <div className="dock left" style={{ width: layout.sizes.left }}>
                <Dock dock="left" render={renderPanel} />
              </div>
              <Splitter dock="left" orientation="vertical" />
            </>
          )}

          <div className="center">
            <CanvasView />
          </div>

          {hasDock('right') && (
            <>
              <Splitter dock="right" orientation="vertical" />
              <div className="dock right" style={{ width: layout.sizes.right }}>
                <Dock dock="right" render={renderPanel} />
              </div>
            </>
          )}
        </div>

        {hasDock('bottom') && (
          <>
            <Splitter dock="bottom" orientation="horizontal" />
            <div className="dock bottom" style={{ height: layout.sizes.bottom }}>
              <Dock dock="bottom" render={renderPanel} />
            </div>
          </>
        )}
      </div>

      <StatusBar />
      <NewProjectDialog />
      <SettingsDialog />
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
