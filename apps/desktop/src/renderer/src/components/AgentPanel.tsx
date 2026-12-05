import { useEffect, useMemo, useState } from 'react'
import { useWorkbench } from '../store/workbench'

interface PendingApproval {
  id: string
  title: string
  detail?: string
}

export default function AgentPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const events = useWorkbench((s) => s.agentEvents)
  const debugMode = useWorkbench((s) => s.debugMode)
  const humanControl = useWorkbench((s) => s.humanControl)
  const hasApiKey = useWorkbench((s) => s.hasApiKey)
  const agentRunning = useWorkbench((s) => s.agentRunning)
  const setDebugMode = useWorkbench((s) => s.setDebugMode)
  const setHumanControl = useWorkbench((s) => s.setHumanControl)
  const setAgentRunning = useWorkbench((s) => s.setAgentRunning)
  const pushAgentEvent = useWorkbench((s) => s.pushAgentEvent)
  const showToast = useWorkbench((s) => s.showToast)
  const undoAction = useWorkbench((s) => s.undoAction)
  const loadProviderConfig = useWorkbench((s) => s.loadProviderConfig)
  const saveApiKey = useWorkbench((s) => s.saveApiKey)
  const [apiKey, setApiKey] = useState('')
  const [resolvedApprovals, setResolvedApprovals] = useState<string[]>([])

  useEffect(() => {
    void loadProviderConfig()
  }, [loadProviderConfig])

  useEffect(() => {
    return window.pressroom.agent.onEvent(pushAgentEvent)
  }, [pushAgentEvent])

  const pendingApprovals = useMemo<PendingApproval[]>(() => {
    const resolved = new Set(resolvedApprovals)
    const list: PendingApproval[] = []
    for (const event of events) {
      if (event.kind !== 'approval') continue
      const raw = event.raw as { id?: string; approved?: boolean } | undefined
      const id = raw?.id
      if (!id) continue
      if (raw?.approved !== undefined) {
        resolved.add(id)
        continue
      }
      if (!resolved.has(id)) {
        list.push({ id, title: event.title, detail: event.detail })
      }
    }
    return list
  }, [events, resolvedApprovals])

  const call = async (action: () => Promise<unknown>): Promise<void> => {
    try {
      await action()
    } catch (error) {
      showToast((error as Error).message)
    }
  }

  const start = async (): Promise<void> => {
    if (!project) return
    if (!hasApiKey) {
      showToast('请先配置 DeepSeek API Key')
      return
    }
    setAgentRunning(true)
    await call(() => window.pressroom.agent.start(project, '完成本期周报排版'))
  }

  const takeOver = async (): Promise<void> => {
    await call(() => window.pressroom.agent.pause())
    setHumanControl(true)
  }

  const continueAgent = async (): Promise<void> => {
    if (!project) return
    setHumanControl(false)
    setAgentRunning(true)
    await call(() => window.pressroom.agent.resume(project))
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
        {pendingApprovals.map((approval) => (
          <div key={approval.id} className="timeline-item" data-status="running">
            <span className="dot" />
            <div style={{ flex: 1 }}>
              <div className="title">需要人工确认：{approval.title}</div>
              {approval.detail && <div className="detail">{approval.detail}</div>}
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    setResolvedApprovals((prev) => [...prev, approval.id])
                    void call(() => window.pressroom.agent.approve(approval.id, true))
                  }}
                >
                  允许
                </button>
                <button
                  className="btn btn-danger"
                  onClick={() => {
                    setResolvedApprovals((prev) => [...prev, approval.id])
                    void call(() => window.pressroom.agent.approve(approval.id, false))
                  }}
                >
                  拒绝
                </button>
              </div>
            </div>
          </div>
        ))}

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
          disabled={!project || humanControl || agentRunning}
          onClick={() => void start()}
        >
          Run
        </button>
        <button
          className="btn btn-ghost"
          disabled={!project || !agentRunning}
          onClick={() => void call(() => window.pressroom.agent.pause())}
        >
          Pause
        </button>
        <button
          className="btn btn-ghost"
          disabled={!project || !humanControl}
          onClick={() => void continueAgent()}
        >
          Resume
        </button>
        <button
          className="btn btn-ghost"
          disabled={!project || !agentRunning}
          onClick={() => {
            setAgentRunning(false)
            void call(() => window.pressroom.agent.stop())
          }}
        >
          Stop
        </button>
        <button
          className="btn btn-accent"
          disabled={!project || humanControl}
          onClick={() => void takeOver()}
        >
          Take Over
        </button>
        <button className="btn btn-ghost" disabled={!project} onClick={undoAction}>
          Undo Agent Changes
        </button>
      </div>

      <div className="agent-controls" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>DeepSeek</label>
          <input
            type="password"
            placeholder={hasApiKey ? '已配置（重新输入可覆盖）' : 'API Key'}
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
          />
          <button
            className="btn btn-ghost"
            disabled={apiKey.trim().length === 0}
            onClick={() => {
              void saveApiKey(apiKey.trim())
              setApiKey('')
            }}
          >
            保存
          </button>
        </div>
        <div className="empty" style={{ padding: 0 }}>
          {hasApiKey ? 'API Key 存于系统凭据管理器' : '未配置 API Key，Agent 无法运行'}
        </div>
      </div>
    </aside>
  )
}
