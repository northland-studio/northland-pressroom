import { useEffect, useMemo, useState } from 'react'
import Panel from '../components/Panel'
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
  const [resolved, setResolved] = useState<string[]>([])

  useEffect(() => {
    void loadProviderConfig()
  }, [loadProviderConfig])

  useEffect(() => {
    return window.pressroom.agent.onEvent(pushAgentEvent)
  }, [pushAgentEvent])

  const pending = useMemo<PendingApproval[]>(() => {
    const done = new Set(resolved)
    const list: PendingApproval[] = []
    for (const event of events) {
      if (event.kind !== 'approval') continue
      const raw = event.raw as { id?: string; approved?: boolean } | undefined
      const id = raw?.id
      if (!id) continue
      if (raw?.approved !== undefined) {
        done.add(id)
        continue
      }
      if (!done.has(id)) list.push({ id, title: event.title, detail: event.detail })
    }
    return list
  }, [events, resolved])

  const call = async (action: () => Promise<unknown>): Promise<void> => {
    try {
      await action()
    } catch (error) {
      showToast((error as Error).message)
    }
  }

  return (
    <Panel
      id="agent"
      title="Agent 时间线"
      actions={
        <label style={{ display: 'flex', gap: 4, alignItems: 'center', fontWeight: 400 }}>
          <input
            type="checkbox"
            checked={debugMode}
            onChange={(event) => setDebugMode(event.target.checked)}
          />
          调试
        </label>
      }
    >
      {humanControl && <div className="human-control">人工接管中</div>}

      {pending.map((approval) => (
        <div key={approval.id} className="timeline-item" data-status="running">
          <span className="dot" />
          <div style={{ flex: 1 }}>
            <div className="title">需要确认：{approval.title}</div>
            {approval.detail && <div className="detail">{approval.detail}</div>}
            <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
              <button
                className="btn btn-primary"
                onClick={() => {
                  setResolved((prev) => [...prev, approval.id])
                  void call(() => window.pressroom.agent.approve(approval.id, true))
                }}
              >
                允许
              </button>
              <button
                className="btn btn-danger"
                onClick={() => {
                  setResolved((prev) => [...prev, approval.id])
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
          <div style={{ minWidth: 0 }}>
            <div className="title">{event.title}</div>
            {event.detail && <div className="detail">{event.detail}</div>}
            {debugMode && event.raw !== undefined && (
              <div className="detail">{JSON.stringify(event.raw, null, 2)}</div>
            )}
          </div>
        </div>
      ))}

      <div className="agent-controls" style={{ borderTop: 0, padding: '8px 0 0' }}>
        <button
          className="btn btn-primary"
          disabled={!project || humanControl || agentRunning}
          onClick={() => {
            if (!project) return
            if (!hasApiKey) {
              showToast('请先配置 DeepSeek API Key')
              return
            }
            setAgentRunning(true)
            void call(() => window.pressroom.agent.start(project, '完成本期周报排版'))
          }}
        >
          运行
        </button>
        <button
          className="btn btn-ghost"
          disabled={!agentRunning}
          onClick={() => void call(() => window.pressroom.agent.pause())}
        >
          暂停
        </button>
        <button
          className="btn btn-accent"
          disabled={!project || humanControl}
          onClick={() => {
            setHumanControl(true)
            void call(() => window.pressroom.agent.pause())
          }}
        >
          人工接管
        </button>
        <button
          className="btn btn-ghost"
          disabled={!humanControl || !project}
          onClick={() => {
            if (!project) return
            setHumanControl(false)
            setAgentRunning(true)
            void call(() => window.pressroom.agent.resume(project))
          }}
        >
          继续
        </button>
        <button
          className="btn btn-ghost"
          disabled={!agentRunning}
          onClick={() => {
            setAgentRunning(false)
            void call(() => window.pressroom.agent.stop())
          }}
        >
          停止
        </button>
        <button className="btn btn-ghost" disabled={!project} onClick={undoAction}>
          撤销 Agent 修改
        </button>
      </div>

      <div className="field" style={{ marginTop: 8 }}>
        <label>模型 Key</label>
        <input
          type="password"
          placeholder={hasApiKey ? '已配置' : 'DeepSeek API Key'}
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
    </Panel>
  )
}
