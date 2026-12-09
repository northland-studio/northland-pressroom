import { useEffect, useState } from 'react'
import type { MemberStatus } from '@pressroom/site-xuanjian'
import type { SiteSessionInfo } from '../../../shared/ipc'
import type { AppSettings } from '../../../shared/settings'
import { useWorkbench } from '../store/workbench'

type TabId = 'model' | 'agent' | 'skill' | 'ui' | 'account'

const TABS: { id: TabId; label: string }[] = [
  { id: 'model', label: '模型' },
  { id: 'agent', label: 'Agent' },
  { id: 'skill', label: '排版 Skill' },
  { id: 'ui', label: '界面' },
  { id: 'account', label: '玄剑账号' }
]

function formatExpiry(expiresAt?: number): string {
  if (!expiresAt) return '未知'
  const minutes = Math.max(0, Math.round((expiresAt - Date.now()) / 60_000))
  return `${new Date(expiresAt).toLocaleString('zh-CN')}（${minutes} 分钟后过期）`
}

/** 设置页：必要参数 + xuanjian.top OAuth 账号管理 */
export default function SettingsDialog(): JSX.Element | null {
  const open = useWorkbench((s) => s.settingsOpen)
  const setOpen = useWorkbench((s) => s.setSettingsOpen)
  const settings = useWorkbench((s) => s.settings)
  const saveSettings = useWorkbench((s) => s.saveSettings)
  const resetSettings = useWorkbench((s) => s.resetSettings)
  const hasApiKey = useWorkbench((s) => s.hasApiKey)
  const saveApiKey = useWorkbench((s) => s.saveApiKey)
  const clearApiKey = useWorkbench((s) => s.clearApiKey)
  const loadProviderConfig = useWorkbench((s) => s.loadProviderConfig)
  const siteUser = useWorkbench((s) => s.siteUser)
  const siteBusy = useWorkbench((s) => s.siteBusy)
  const loginSite = useWorkbench((s) => s.loginSite)
  const logoutSite = useWorkbench((s) => s.logoutSite)
  const refreshSiteUser = useWorkbench((s) => s.refreshSiteUser)
  const skills = useWorkbench((s) => s.skills)
  const skillsDir = useWorkbench((s) => s.skillsDir)
  const loadSkills = useWorkbench((s) => s.loadSkills)
  const importSkills = useWorkbench((s) => s.importSkills)
  const deleteSkill = useWorkbench((s) => s.deleteSkill)
  const openSkillsDir = useWorkbench((s) => s.openSkillsDir)

  const [tab, setTab] = useState<TabId>('model')
  const [draft, setDraft] = useState<AppSettings>(settings)
  const [apiKey, setApiKey] = useState('')
  const [member, setMember] = useState<MemberStatus | null>(null)
  const [session, setSession] = useState<SiteSessionInfo | null>(null)
  const [logPath, setLogPath] = useState('')

  useEffect(() => setDraft(settings), [settings])

  useEffect(() => {
    if (!open) return
    void loadProviderConfig()
    void refreshSiteUser()
    void loadSkills()
    void window.pressroom.logs
      .path()
      .then(setLogPath)
      .catch(() => setLogPath(''))
  }, [open, loadProviderConfig, refreshSiteUser, loadSkills])

  useEffect(() => {
    if (!open || tab !== 'account') return
    let cancelled = false
    void (async () => {
      try {
        const [memberStatus, sessionInfo] = await Promise.all([
          window.pressroom.site.getMember(),
          window.pressroom.site.session()
        ])
        if (cancelled) return
        setMember(memberStatus)
        setSession(sessionInfo)
      } catch {
        if (cancelled) return
        setMember(null)
        setSession(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, tab, siteUser])

  if (!open) return null

  return (
    <div className="settings-overlay" onPointerDown={() => setOpen(false)}>
      <div className="settings-dialog" onPointerDown={(event) => event.stopPropagation()}>
        <div className="settings-header">
          <h2>设置</h2>
          <div className="settings-tabs">
            {TABS.map((item) => (
              <button
                key={item.id}
                className={tab === item.id ? 'active' : ''}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-body">
          {tab === 'model' && (
            <>
              <div className="field">
                <label>API Key</label>
                <input
                  type="password"
                  placeholder={hasApiKey ? '已配置（留空则不修改）' : 'DeepSeek API Key'}
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                />
                <button
                  className="btn btn-primary"
                  disabled={apiKey.trim().length === 0}
                  onClick={() => {
                    void saveApiKey(apiKey.trim())
                    setApiKey('')
                  }}
                >
                  保存
                </button>
                <button
                  className="btn btn-ghost"
                  disabled={!hasApiKey}
                  onClick={() => void clearApiKey()}
                >
                  清除
                </button>
              </div>
              <div className="empty settings-hint">
                {hasApiKey
                  ? 'API Key 只存于系统凭据管理器，不写入项目文件、不上传。'
                  : '未配置 API Key，Agent 无法运行。'}
              </div>

              <div className="field">
                <label>文本模型</label>
                <input
                  value={draft.model.textModel}
                  onChange={(event) =>
                    setDraft({ ...draft, model: { ...draft.model, textModel: event.target.value } })
                  }
                />
              </div>
              <div className="field">
                <label>视觉模型</label>
                <input
                  value={draft.model.visionModel}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      model: { ...draft.model, visionModel: event.target.value }
                    })
                  }
                />
              </div>
              <div className="field">
                <label>思考模式</label>
                <label className="settings-check">
                  <input
                    type="checkbox"
                    checked={draft.model.thinking}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        model: { ...draft.model, thinking: event.target.checked }
                      })
                    }
                  />
                  开启（关闭后采样参数 temperature 才生效）
                </label>
              </div>
              <div className="field">
                <label>思考强度</label>
                <select
                  value={draft.model.reasoningEffort}
                  disabled={!draft.model.thinking}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      model: {
                        ...draft.model,
                        reasoningEffort: event.target
                          .value as AppSettings['model']['reasoningEffort']
                      }
                    })
                  }
                >
                  <option value="low">低（low）</option>
                  <option value="high">高（high）</option>
                  <option value="max">最高（max）</option>
                </select>
              </div>
              <div className="field">
                <label>修复次数</label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={draft.model.structuredRepairAttempts}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      model: {
                        ...draft.model,
                        structuredRepairAttempts: Number(event.target.value)
                      }
                    })
                  }
                />
              </div>
              <div className="empty settings-hint">
                结构化输出校验失败后的定向修复次数（不含首次生成）。
              </div>
            </>
          )}

          {tab === 'agent' && (
            <>
              <div className="field">
                <label>最大步数</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={draft.agent.maxSteps}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      agent: { ...draft.agent, maxSteps: Number(event.target.value) }
                    })
                  }
                />
              </div>
              <div className="field">
                <label>视觉迭代</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={draft.agent.maxIterations}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      agent: { ...draft.agent, maxIterations: Number(event.target.value) }
                    })
                  }
                />
              </div>
              <div className="field">
                <label>Token 预算</label>
                <input
                  type="number"
                  min={1000}
                  max={10000000}
                  value={draft.agent.tokenBudget}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      agent: { ...draft.agent, tokenBudget: Number(event.target.value) }
                    })
                  }
                />
              </div>
              <div className="field">
                <label>视觉预算</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={draft.agent.visionBudget}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      agent: { ...draft.agent, visionBudget: Number(event.target.value) }
                    })
                  }
                />
              </div>
              <div className="field">
                <label>工具重试</label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={draft.agent.retryLimit}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      agent: { ...draft.agent, retryLimit: Number(event.target.value) }
                    })
                  }
                />
              </div>
              <div className="empty settings-hint">预算在 Agent 下一次启动时生效。</div>
              <div className="field">
                <label>运行模式</label>
                <select
                  value={draft.agent.mode}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      agent: {
                        ...draft.agent,
                        mode: event.target.value as AppSettings['agent']['mode']
                      }
                    })
                  }
                >
                  <option value="agent">总编辑自由编排（可跳过 / 回退环节）</option>
                  <option value="workflow">标准出版流程（计划 → 素材 → 排版 → 人工审阅）</option>
                </select>
              </div>
            </>
          )}

          {tab === 'skill' && (
            <>
              <div
                className="skill-drop"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault()
                  const paths = [...event.dataTransfer.files]
                    .map((file) => window.pressroom.files.pathForFile(file))
                    .filter((path) => path.length > 0)
                  if (paths.length > 0) void importSkills(paths)
                }}
              >
                <div className="skill-drop-title">把 .md 排版 Skill 拖到这里</div>
                <div className="skill-drop-actions">
                  <button className="btn btn-ghost" onClick={() => void importSkills(null)}>
                    选择文件…
                  </button>
                  <button className="btn btn-ghost" onClick={() => void openSkillsDir()}>
                    打开文件夹
                  </button>
                  <button className="btn btn-ghost" onClick={() => void loadSkills()}>
                    重新读取
                  </button>
                </div>
                <div className="settings-hint">目录：{skillsDir || '（启动后自动创建）'}</div>
              </div>

              {skills.map((skill) => {
                const checked = draft.agent.skillIds.includes(skill.id)
                return (
                  <div key={skill.id} className="skill-card">
                    <label className="settings-check">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => {
                          const next = event.target.checked
                            ? [...draft.agent.skillIds, skill.id]
                            : draft.agent.skillIds.filter((id) => id !== skill.id)
                          setDraft({ ...draft, agent: { ...draft.agent, skillIds: next } })
                        }}
                      />
                      <span>
                        {skill.name}
                        <span className="badge">
                          {skill.source === 'external' ? '用户' : '内置'}
                        </span>
                        {skill.columns !== undefined && (
                          <span className="badge warn">{skill.columns} 栏</span>
                        )}
                      </span>
                    </label>
                    <div className="skill-desc">{skill.description}</div>
                    <details className="skill-details">
                      <summary>查看版式规范</summary>
                      <pre className="skill-instructions">{skill.instructions}</pre>
                    </details>
                    {skill.source === 'external' && (
                      <div className="settings-actions">
                        <button
                          className="btn btn-danger"
                          onClick={() => void deleteSkill(skill.id)}
                        >
                          删除
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
              {skills.length === 0 && <div className="empty">没有可用的排版 skill</div>}
              <div className="empty settings-hint">
                Skill 文件放在 AppData 的应用目录下；frontmatter 写 id / name / description /
                columns / typeScale，正文写版式规范。安装目录自带的 skill 只读，不能删除。
              </div>
            </>
          )}

          {tab === 'ui' && (
            <>
              <div className="field">
                <label>界面主题</label>
                <select
                  value={draft.ui.theme}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      ui: { theme: event.target.value as AppSettings['ui']['theme'] }
                    })
                  }
                >
                  <option value="dark">深色界面 + 浅色纸张</option>
                  <option value="light">浅色界面</option>
                </select>
              </div>
              <div className="field">
                <label>诊断日志</label>
                <button
                  className="btn btn-ghost"
                  onClick={() => void window.pressroom.logs.openDir()}
                >
                  打开日志目录
                </button>
              </div>
              <div className="empty settings-hint">
                日志按天写入 AppData 下的 logs 目录，保留 14 天：
                <br />
                {logPath || '（启动后生成）'}
              </div>
            </>
          )}

          {tab === 'account' && (
            <>
              <div className="account-card">
                {siteUser ? (
                  <>
                    {siteUser.avatar ? (
                      <img
                        className="account-avatar"
                        src={siteUser.avatar}
                        alt={siteUser.nickname}
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="account-avatar fallback">{siteUser.nickname.slice(0, 1)}</div>
                    )}
                    <div className="account-meta">
                      <div className="account-name">
                        {siteUser.nickname}
                        {siteUser.level !== undefined && (
                          <span className="badge">Lv.{siteUser.level}</span>
                        )}
                        {siteUser.title && <span className="badge warn">{siteUser.title}</span>}
                      </div>
                      <div className="account-sub">
                        @{siteUser.username} · ID {siteUser.id}
                      </div>
                      <div className="account-sub">贡献点 {siteUser.contribution ?? 0}</div>
                    </div>
                  </>
                ) : (
                  <div className="empty">尚未登录 xuanjian.top</div>
                )}
              </div>

              <div className="field">
                <label>会员状态</label>
                <span className="settings-value">
                  {member
                    ? member.isMember
                      ? '有效'
                      : `无效${member.reason ? `：${member.reason}` : ''}`
                    : '—'}
                </span>
              </div>
              <div className="field">
                <label>游戏 ID</label>
                <span className="settings-value">{member?.gameId ?? siteUser?.gameId ?? '—'}</span>
              </div>
              <div className="field">
                <label>授权范围</label>
                <span className="settings-value">{session?.scope ?? '—'}</span>
              </div>
              <div className="field">
                <label>令牌过期</label>
                <span className="settings-value">
                  {session?.loggedIn ? formatExpiry(session.expiresAt) : '—'}
                </span>
              </div>

              <div className="settings-actions">
                {siteUser ? (
                  <button
                    className="btn btn-danger"
                    disabled={siteBusy}
                    onClick={() => void logoutSite()}
                  >
                    退出登录
                  </button>
                ) : (
                  <button
                    className="btn btn-primary"
                    disabled={siteBusy}
                    onClick={() => void loginSite()}
                  >
                    登录 xuanjian.top
                  </button>
                )}
              </div>
              <div className="empty settings-hint">
                令牌只存于系统凭据管理器；退出登录会吊销 refresh_token 并清除本地令牌。
              </div>
            </>
          )}
        </div>

        <div className="settings-footer">
          <button className="btn btn-ghost" onClick={() => void resetSettings()}>
            恢复默认
          </button>
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={() => setOpen(false)}>
            关闭
          </button>
          <button
            className="btn btn-primary"
            onClick={() => {
              void saveSettings(draft)
              setOpen(false)
            }}
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  )
}
