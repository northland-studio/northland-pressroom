import { useEffect, useState } from 'react'
import Panel from '../components/Panel'
import { useWorkbench } from '../store/workbench'

export default function SubmissionsPanel(): JSX.Element {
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
    <Panel id="submissions" title="投稿">
      {!siteUser && (
        <>
          <div className="empty">登录 xuanjian.top 后可检索投稿中心。</div>
          <button className="btn btn-primary" disabled={siteBusy} onClick={() => void loginSite()}>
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
          <div className="field">
            <label>账号</label>
            <span style={{ flex: 1 }}>{siteUser.nickname}</span>
            <button className="btn btn-ghost" onClick={() => void logoutSite()}>
              退出
            </button>
          </div>

          {submissions.length === 0 && <div className="empty">没有投稿结果。</div>}
          {submissions.map((submission) => (
            <div key={submission.id} className="list-row">
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {submission.title}
              </span>
              <span className="meta">
                {submission.author.nickname} · 附件 {submission.files.length}
              </span>
            </div>
          ))}
        </>
      )}
    </Panel>
  )
}
