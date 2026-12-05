import { useEffect } from 'react'
import AgentPanel from './components/AgentPanel'
import BottomPanel from './components/BottomPanel'
import CanvasView from './components/CanvasView'
import LeftPanel from './components/LeftPanel'
import TopBar from './components/TopBar'
import { useWorkbench } from './store/workbench'

export default function App(): JSX.Element {
  const toast = useWorkbench((s) => s.toast)
  const applyAgentProject = useWorkbench((s) => s.applyAgentProject)

  useEffect(() => {
    return window.pressroom.project.onUpdated(applyAgentProject)
  }, [applyAgentProject])

  return (
    <div className="workbench">
      <TopBar />
      <div className="body">
        <LeftPanel />
        <CanvasView />
        <AgentPanel />
      </div>
      <BottomPanel />
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
