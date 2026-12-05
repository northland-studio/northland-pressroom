import { useEffect, useState } from 'react'
import { useWorkbench, type LeftTab } from '../store/workbench'

const TABS: { id: LeftTab; label: string }[] = [
  { id: 'assets', label: '素材' },
  { id: 'submissions', label: '投稿' },
  { id: 'images', label: '图片' },
  { id: 'templates', label: '模板' },
  { id: 'sources', label: '来源' }
]

export default function LeftPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const leftTab = useWorkbench((s) => s.leftTab)
  const setLeftTab = useWorkbench((s) => s.setLeftTab)
  const siteUser = useWorkbench((s) => s.siteUser)
  const submissions = useWorkbench((s) => s.submissions)
  const siteBusy = useWorkbench((s) => s.siteBusy)
  const refreshSiteUser = useWorkbench((s) => s.refreshSiteUser)
  const loginSite = useWorkbench((s) => s.loginSite)
  const logoutSite = useWorkbench((s) => s.logoutSite)
  const loadSubmissions = useWorkbench((s) => s.loadSubmissions)
  const [keyword, setKeyword] = useState('')

  useEffect(() => {
    void refreshSiteUser()
  }, [refreshSiteUser])

  return (
    <aside className="panel">
      <div className="tabs">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            className={`tab ${leftTab === tab.id ? 'active' : ''}`}
            onClick={() => setLeftTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div className="panel-body">
        {!project && <div className="empty">打开或新建项目后在此管理素材。</div>}

        {project && leftTab === 'assets' && (
          <>
            <div className="empty">项目素材（{project.assets.length}）</div>
            {project.assets.map((asset) => (
              <div key={asset.id} className="timeline-item">
                <span className="dot" />
                <div>
                  <div className="title">{asset.name}</div>
                  <div className="detail">{asset.uri}</div>
                </div>
              </div>
            ))}
          </>
        )}

        {project && leftTab === 'submissions' && (
          <div>
            {!siteUser && (
              <>
                <div className="empty">登录 xuanjian.top 后可检索投稿。</div>
                <button
                  className="btn btn-primary"
                  disabled={siteBusy}
                  onClick={() => void loginSite()}
                >
                  登录 xuanjian.top
                </button>
              </>
            )}

            {siteUser && (
              <>
                <div className="field">
                  <input
                    placeholder="搜索投稿关键词"
                    value={keyword}
                    onChange={(event) => setKeyword(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void loadSubmissions(keyword || undefined)
                    }}
                  />
                  <button
                    className="btn btn-ghost"
                    disabled={siteBusy}
                    onClick={() => void loadSubmissions(keyword || undefined)}
                  >
                    搜索
                  </button>
                </div>
                <div className="empty">
                  {siteUser.nickname} · 投稿 {submissions.length} 条
                  <button
                    className="btn btn-ghost"
                    style={{ marginLeft: 8 }}
                    onClick={() => void logoutSite()}
                  >
                    退出
                  </button>
                </div>
                {submissions.map((submission) => (
                  <div key={submission.id} className="timeline-item">
                    <span className="dot" />
                    <div>
                      <div className="title">{submission.title}</div>
                      <div className="detail">
                        {submission.author.nickname} · {submission.createdAt} · 附件{' '}
                        {submission.files.length}
                      </div>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        )}

        {project && leftTab === 'images' && (
          <>
            <div className="empty">
              图片素材（{project.assets.filter((a) => a.type === 'image').length}）
            </div>
          </>
        )}

        {project && leftTab === 'templates' && (
          <div className="empty">底图模板：导入报纸底图后可在画布上定义区域。</div>
        )}

        {project && leftTab === 'sources' && (
          <>
            <div className="empty">来源引用（{project.sourceRefs.length}）</div>
            {project.sourceRefs.map((ref) => (
              <div key={ref.id} className="timeline-item">
                <span className="dot" />
                <div>
                  <div className="title">
                    {ref.title}{' '}
                    <span className={`badge ${ref.reliability === 'unverified' ? 'warn' : ''}`}>
                      {ref.reliability === 'unverified' ? '未核实' : '已核实'}
                    </span>
                  </div>
                  <div className="detail">
                    {ref.kind}
                    {ref.url ? ` · ${ref.url}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </aside>
  )
}
