import { useEffect } from 'react'
import { useWorkbench } from '../store/workbench'

export default function AgentPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const events = useWorkbench((s) => s.agentEvents)
  const debugMode = useWorkbench((s) => s.debugMode)
  const humanControl = useWorkbench((s) => s.humanControl)
  const setDebugMode = useWorkbench((s) => s.setDebugMode)
  const setHumanControl = useWorkbench((s) => s.setHumanControl)
  const pushAgentEvent = useWorkbench((s) => s.pushAgentEvent)
  const showToast = useWorkbench((s) => s.showToast)
  const undoAction = useWorkbench((s) => s.undoAction)

  useEffect(() => {
    return window.pressroom.agent.onEvent(pushAgentEvent)
  }, [pushAgentEvent])

  const call = async (action: () => Promise<unknown>): Promise<void> => {
    try {
      await action()
    } catch (error) {
      showToast((error as Error).message)
    }
  }

  return (
    <aside className="panel right">
      <div className="panel-header">
        <span>Agent Timeline</span>
        <label style={{ display: 'flex', gap: 4, alignItems: 'center', fontWeight: 500 }}>
          <input
            type="checkbox"
            checked={debugMode}
            onChange={(event) => setDebugMode(event.target.checked)}
          />
          Debug
        </label>
      </div>

      {humanControl && <div className="human-control">HUMAN CONTROL</div>}

      <div className="panel-body">
        {events.length === 0 && <div className="empty">Agent 尚未开始工作。</div>}
        {events.map((event) => (
          <div key={event.id} className="timeline-item" data-status={event.status ?? 'pending'}>
            <span className="dot" />
            <div>
              <div className="title">{event.title}</div>
              {event.detail && <div className="detail">{event.detail}</div>}
              {debugMode && event.raw !== undefined && (
                <div className="detail">{JSON.stringify(event.raw, null, 2)}</div>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="agent-controls">
        <button
          className="btn btn-primary"
          disabled={!project || humanControl}
          onClick={() =>
            void call(() => window.pressroom.agent.start(project!, '完成本期周报排版'))
          }
        >
          Run
        </button>
        <button
          className="btn btn-ghost"
          disabled={!project || humanControl}
          onClick={() => void call(() => window.pressroom.agent.pause())}
        >
          Pause
        </button>
        <button
          className="btn btn-ghost"
          disabled={!project || !humanControl}
          onClick={() => void call(() => window.pressroom.agent.resume(project!))}
        >
          Resume
        </button>
        <button
          className="btn btn-ghost"
          disabled={!project}
          onClick={() => void call(() => window.pressroom.agent.stop())}
        >
          Stop
        </button>
        <button
          className="btn btn-accent"
          disabled={!project || humanControl}
          onClick={() => setHumanControl(true)}
        >
          Take Over
        </button>
        <button
          className="btn btn-ghost"
          disabled={!humanControl}
          onClick={() => setHumanControl(false)}
        >
          Continue
        </button>
        <button className="btn btn-ghost" disabled={!project} onClick={undoAction}>
          Undo Agent Changes
        </button>
      </div>
    </aside>
  )
}
