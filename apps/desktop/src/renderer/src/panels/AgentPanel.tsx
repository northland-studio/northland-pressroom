import { useEffect, useMemo, useRef, useState } from 'react'
import Panel from '../components/Panel'
import { useWorkbench } from '../store/workbench'

interface PendingApproval {
  id: string
  title: string
  detail?: string
}

const DEFAULT_GOAL = '完成本期周报排版'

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
  const setSettingsOpen = useWorkbench((s) => s.setSettingsOpen)
  const [resolved, setResolved] = useState<string[]>([])
  const [instruction, setInstruction] = useState('')

  useEffect(() => {
    void loadProviderConfig()
  }, [loadProviderConfig])

  useEffect(() => {
    return window.pressroom.agent.onEvent(pushAgentEvent)
  }, [pushAgentEvent])

  // 控件状态以时间线为准：completed / failed / cancelled / paused 之后必须解除「运行中」，
  // 否则按钮和指令输入框会一直停在禁用状态
  useEffect(() => {
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (event?.kind !== 'state' || !event.title.startsWith('Agent 状态：')) continue
      const status = event.title.slice('Agent 状态：'.length)
      const finished =
        status.startsWith('completed') ||
        status.startsWith('failed') ||
        status.startsWith('cancelled') ||
        status.startsWith('paused')
      setAgentRunning(!finished)
      return
    }
  }, [events, setAgentRunning])

  // 重启后把本地状态库里仍挂起的运行与待审批项挂回时间线（每次挂载只做一次）
  // 运行中不恢复：同一次运行被两处 resume 会写坏状态库
  const restoredRef = useRef(false)
  useEffect(() => {
    if (restoredRef.current || !project || agentRunning) return
    restoredRef.current = true
    void call(() => window.pressroom.agent.restore(project))
  }, [project, agentRunning])

  const pending = useMemo<PendingApproval[]>(() => {
    const done = new Set(resolved)
    const byId = new Map<string, PendingApproval>()
    for (const event of events) {
      if (event.kind !== 'approval') continue
      const raw = event.raw as
        | { id?: string; approved?: boolean; pending?: boolean; toolName?: string }
        | undefined
      const id = raw?.id
      if (!id) continue
      if (raw?.approved !== undefined) {
        done.add(id)
        byId.delete(id)
        continue
      }
      // 只有宿主明确标记 pending 的事件才渲染按钮（时间线里的原始 chunk 事件不渲染）
      if (raw?.pending !== true) continue
      if (done.has(id) || byId.has(id)) continue
      byId.set(id, {
        id,
        title: raw.toolName ?? event.title,
        detail: event.detail
      })
    }
    return [...byId.values()]
  }, [events, resolved])

  const call = async (action: () => Promise<unknown>): Promise<void> => {
    try {
      await action()
    } catch (error) {
      showToast((error as Error).message)
    }
  }

  const start = (goal: string): void => {
    if (!project) return
    if (!hasApiKey) {
      showToast('请先配置 DeepSeek API Key')
      return
    }
    setAgentRunning(true)
    void call(() => window.pressroom.agent.start(project, goal))
  }

  const send = (): void => {
    const goal = instruction.trim()
    if (goal.length === 0) {
      start(DEFAULT_GOAL)
      return
    }
    setInstruction('')
    start(goal)
  }

  return (
    <Panel
      id="agent"
      title="Agent 时间线"
      fill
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
      <div className="agent-panel">
        <div className="agent-timeline">
          {events.length === 0 && <div className="empty">Agent 尚未开始工作。</div>}
          {events.map((event) => {
            const fold = (event.raw as { fold?: boolean } | undefined)?.fold === true
            return (
              <div key={event.id} className="timeline-item" data-status={event.status ?? 'pending'}>
                <span className="dot" />
                <div style={{ minWidth: 0, flex: 1 }}>
                  {fold ? (
                    // 模型思考 / 输出：全模式可见，默认收起，点击展开
                    <details className="timeline-fold">
                      <summary>{event.title}</summary>
                      <div className="detail">{event.detail}</div>
                    </details>
                  ) : (
                    <>
                      <div className="title">{event.title}</div>
                      {event.detail && <div className="detail">{event.detail}</div>}
                    </>
                  )}
                  {debugMode && event.raw !== undefined && (
                    <div className="detail">{JSON.stringify(event.raw, null, 2)}</div>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {/* 底部固定控制台：待确认、指令输入与运行控制始终可见，不会被时间线挤出可视区 */}
        <div className="agent-console">
          {humanControl && <div className="human-control">人工接管中</div>}

          {pending.map((approval) => (
            <div key={approval.id} className="timeline-item approval" data-status="running">
              <span className="dot" />
              <div style={{ flex: 1, minWidth: 0 }}>
                {/* 按钮放在标题行：详情再长也不会把「允许 / 拒绝」挤出可视区 */}
                <div className="approval-head">
                  <div className="title">需要确认：{approval.title}</div>
                  <div className="approval-actions">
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
                {approval.detail && <div className="detail approval-detail">{approval.detail}</div>}
              </div>
            </div>
          ))}

          {/* 运行控制放在指令输入之前：控制台再挤，按钮也先在可视区里 */}
          <div className="agent-controls">
            <button
              className="btn btn-primary"
              disabled={!project || humanControl || agentRunning}
              onClick={send}
              title="Ctrl+Enter 发送"
            >
              {instruction.trim().length > 0 ? '发送指令' : '运行'}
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

          <textarea
            className="agent-instruction"
            rows={3}
            value={instruction}
            placeholder={
              agentRunning
                ? 'Agent 运行中：暂停或停止后可下达新指令'
                : '用自然语言告诉 Agent 要做什么，例如「把头条字号调大、换成衬线字体，并补一张投稿配图」'
            }
            disabled={!project || agentRunning || humanControl}
            onChange={(event) => setInstruction(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                send()
              }
            }}
          />

          <div className="field">
            <label>模型 Key</label>
            <span style={{ flex: 1, color: 'var(--text-3)' }}>
              {hasApiKey ? '已配置' : '未配置'}
            </span>
            <button className="btn btn-ghost" onClick={() => setSettingsOpen(true)}>
              在设置中配置
            </button>
          </div>
        </div>
      </div>
    </Panel>
  )
}
