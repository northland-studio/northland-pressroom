import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentTimelineEvent } from '../../../shared/ipc'
import Panel from '../components/Panel'
import { useWorkbench } from '../store/workbench'

interface PendingApproval {
  id: string
  title: string
  detail?: string
}

/** 气泡视图里用户发送过的消息；eventCount 记录发送时已有的事件数，用于正确插入位置 */
interface ChatUserMessage {
  id: string
  text: string
  eventCount: number
  attachments: string[]
}

type ChatBlock =
  | { kind: 'user'; id: string; message: ChatUserMessage }
  | { kind: 'tool-group'; id: string; events: AgentTimelineEvent[] }
  | { kind: 'message'; id: string; event: AgentTimelineEvent }

/** 宿主累计的 Token 用量（raw.usage 事件的 stats） */
interface UsageStats {
  rounds: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  reasoningTokens: number
  cachedTokens: number
  contextTokens: number
  estimated: boolean
}

function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 1000) return String(Math.round(value))
  return `${(value / 1000).toFixed(1)}k`
}

const DEFAULT_GOAL = '完成本期周报排版'

export default function AgentPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const filePath = useWorkbench((s) => s.filePath)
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
  const attachments = useWorkbench((s) => s.conversationAttachments)
  const removeAttachment = useWorkbench((s) => s.removeAttachment)
  const clearAttachments = useWorkbench((s) => s.clearAttachments)
  const [resolved, setResolved] = useState<string[]>([])
  const [instruction, setInstruction] = useState('')
  const [view, setView] = useState<'chat' | 'timeline'>('chat')
  const [userMessages, setUserMessages] = useState<ChatUserMessage[]>([])
  const streamRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void loadProviderConfig()
  }, [loadProviderConfig])

  // 切换项目时清空本地对话记录（时间线已由 store 重置）
  useEffect(() => {
    setUserMessages([])
    setResolved([])
  }, [filePath])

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

  // 主进程回写的 project.agentState 是权威状态：等待审批时暂停 / 停止没有时间线事件，
  // 只能靠它解除「运行中」，否则界面会卡住
  useEffect(() => {
    const status = project?.agentState?.status
    if (!status) return
    const finished =
      status === 'idle' ||
      status === 'completed' ||
      status === 'failed' ||
      status === 'cancelled' ||
      status === 'paused'
    setAgentRunning(!finished)
  }, [project?.agentState?.status, setAgentRunning])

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
        { id?: string; approved?: boolean; pending?: boolean; toolName?: string } | undefined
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

  /** 把时间线事件折叠成「用户消息 / 操作卡片 / Agent 气泡」 */
  const blocks = useMemo<ChatBlock[]>(() => {
    const result: ChatBlock[] = []
    let toolBuffer: AgentTimelineEvent[] = []
    const flushTools = (): void => {
      const first = toolBuffer[0]
      if (!first) return
      result.push({ kind: 'tool-group', id: first.id, events: toolBuffer })
      toolBuffer = []
    }

    events.forEach((event, index) => {
      for (const message of userMessages) {
        if (message.eventCount !== index) continue
        flushTools()
        result.push({ kind: 'user', id: message.id, message })
      }

      if (event.kind === 'tool') {
        toolBuffer.push(event)
        return
      }
      flushTools()

      // Token 用量只在底部统计条展示，不进聊天流
      if ((event.raw as { usage?: boolean } | undefined)?.usage === true) return
      // 运行状态行在气泡模式下由结束总结代替，不再逐条刷屏
      if (event.kind === 'state' && event.title.startsWith('Agent 状态：')) return
      // 审批按钮固定在底部控制台，聊天流里不重复渲染
      if (event.kind === 'approval') return
      result.push({ kind: 'message', id: event.id, event })
    })
    flushTools()

    for (const message of userMessages) {
      if (message.eventCount < events.length) continue
      result.push({ kind: 'user', id: message.id, message })
    }
    return result
  }, [events, userMessages])

  /** 最近一次 Token 用量（宿主按运行累计，结束时也写进总结） */
  const usage = useMemo<UsageStats | null>(() => {
    let latest: UsageStats | null = null
    for (const event of events) {
      const raw = event.raw as { usage?: boolean; stats?: UsageStats } | undefined
      if (raw?.usage === true && raw.stats) latest = raw.stats
    }
    return latest
  }, [events])

  // 新消息进来时自动滚到底部
  useEffect(() => {
    const element = streamRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [blocks.length, view])

  /** 把引用的元素 / 选区 / 投稿拼成结构化上下文，附在指令后面 */
  const buildGoal = (text: string): string => {
    if (attachments.length === 0) return text
    const refs = attachments
      .map((item) => {
        const kind = item.kind === 'element' ? '元素' : item.kind === 'region' ? '选区' : '投稿'
        const where = item.pageName ? `页「${item.pageName}」` : ''
        return `[引用${kind}] ${where}${item.label}：${JSON.stringify(item.summary)}`
      })
      .join('\n')
    return `${text}\n\n${refs}`
  }

  const start = (goalText: string): void => {
    if (!project) return
    if (!hasApiKey) {
      showToast('请先配置 DeepSeek API Key')
      return
    }
    const goal = buildGoal(goalText)
    setUserMessages((prev) => [
      ...prev,
      {
        id: `msg-${Date.now()}-${prev.length}`,
        text: goalText,
        eventCount: useWorkbench.getState().agentEvents.length,
        attachments: attachments.map((item) => item.label)
      }
    ])
    clearAttachments()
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
      title="Agent"
      fill
      actions={
        <div className="agent-view-switch">
          <button
            className={view === 'chat' ? 'active' : ''}
            onClick={() => setView('chat')}
            title="对话气泡"
          >
            对话
          </button>
          <button
            className={view === 'timeline' ? 'active' : ''}
            onClick={() => setView('timeline')}
            title="完整时间线（排错用）"
          >
            详情
          </button>
          <label style={{ display: 'flex', gap: 4, alignItems: 'center', fontWeight: 400 }}>
            <input
              type="checkbox"
              checked={debugMode}
              onChange={(event) => setDebugMode(event.target.checked)}
            />
            调试
          </label>
        </div>
      }
    >
      <div className="agent-panel">
        {view === 'chat' ? (
          <div className="chat-stream" ref={streamRef}>
            {blocks.length === 0 && <div className="empty">Agent 尚未开始工作。</div>}
            {blocks.map((block) => {
              if (block.kind === 'user') {
                return (
                  <div key={block.id} className="chat-msg user">
                    <div className="chat-meta">你</div>
                    <div className="chat-bubble">
                      {block.message.text}
                      {block.message.attachments.length > 0 && (
                        <div className="chat-attachment-tags">
                          {block.message.attachments.map((label, index) => (
                            <span key={`${block.id}-${index}`} className="chat-tag">
                              {label}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )
              }

              if (block.kind === 'tool-group') {
                return (
                  <div key={block.id} className="chat-msg agent">
                    <div className="chat-meta">Agent</div>
                    <details className="chat-tool-card">
                      <summary>执行了 {block.events.length} 个操作</summary>
                      {block.events.map((event) => (
                        <div key={event.id} className="chat-tool-line">
                          <span>{event.title}</span>
                          {event.detail && <div className="detail">{event.detail}</div>}
                        </div>
                      ))}
                    </details>
                  </div>
                )
              }

              const raw = block.event.raw as
                { fold?: boolean; foldKind?: string; summary?: boolean } | undefined
              const isReasoning = raw?.fold === true && raw?.foldKind === 'reasoning'
              const isSummary = raw?.summary === true
              const isError = block.event.kind === 'error'
              return (
                <div
                  key={block.id}
                  className={`chat-msg agent ${isError ? 'error' : ''} ${isSummary ? 'summary' : ''}`}
                >
                  <div className="chat-meta">Agent</div>
                  {isReasoning ? (
                    // 思考过程默认展开，可手动收回；子 Agent 的思考带各自标题
                    <details className="chat-think" open>
                      <summary>{block.event.title}</summary>
                      <div className="detail">{block.event.detail}</div>
                    </details>
                  ) : (
                    <div className="chat-bubble">
                      {block.event.title}
                      {block.event.detail && (
                        <div className="chat-detail">{block.event.detail}</div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <div className="agent-timeline" ref={streamRef}>
            {events.length === 0 && <div className="empty">Agent 尚未开始工作。</div>}
            {events.map((event) => {
              const fold = (event.raw as { fold?: boolean } | undefined)?.fold === true
              return (
                <div
                  key={event.id}
                  className="timeline-item"
                  data-status={event.status ?? 'pending'}
                >
                  <span className="dot" />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    {fold ? (
                      // 模型思考 / 输出：全模式可见，默认展开，可手动收回
                      <details className="timeline-fold" open>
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
        )}

        {/* 底部固定控制台：待确认、指令输入与运行控制始终可见，不会被时间线挤出可视区 */}
        <div className="agent-console">
          {humanControl && <div className="human-control">人工接管中</div>}

          {usage && (
            <div className="agent-usage" title="本次运行的 Token 用量（上下文 / 轮次 / 累计消耗）">
              <span>轮次 {usage.rounds}</span>
              <span>
                上下文 {formatTokens(usage.contextTokens)}
                {usage.estimated ? '≈' : ''}
              </span>
              <span>输入 {formatTokens(usage.promptTokens)}</span>
              <span>输出 {formatTokens(usage.completionTokens)}</span>
              {usage.reasoningTokens > 0 && <span>推理 {formatTokens(usage.reasoningTokens)}</span>}
              {usage.cachedTokens > 0 && <span>缓存 {formatTokens(usage.cachedTokens)}</span>}
              <span className="agent-usage-total">合计 {formatTokens(usage.totalTokens)}</span>
            </div>
          )}

          {attachments.length > 0 && (
            <div className="chat-attachment-bar">
              <span className="chat-attachment-label">引用：</span>
              {attachments.map((item) => (
                <span key={item.id} className="chat-tag">
                  {item.label}
                  <button title="移除" onClick={() => removeAttachment(item.id)}>
                    ×
                  </button>
                </span>
              ))}
              <button className="btn btn-ghost" onClick={clearAttachments}>
                清空
              </button>
            </div>
          )}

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
