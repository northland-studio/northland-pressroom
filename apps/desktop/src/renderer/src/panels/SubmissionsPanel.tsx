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
  const addSubmissionAttachment = useWorkbench((s) => s.addSubmissionAttachment)
  const showToast = useWorkbench((s) => s.showToast)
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
          {submissions.map((submission) => {
            const images = submission.files.filter((file) => file.kind === 'image')
            return (
              <details key={submission.id} className="check-item">
                <summary className="list-row" title={submission.title}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {submission.title}
                  </span>
                  <span className="meta">
                    {submission.author.nickname} · 附件 {submission.files.length}
                  </span>
                </summary>
                <div className="check-detail">
                  <div>状态：{submission.status}</div>
                  <div>投稿时间：{new Date(submission.createdAt).toLocaleString('zh-CN')}</div>
                  <div>更新时间：{new Date(submission.updatedAt).toLocaleString('zh-CN')}</div>
                  {submission.tags && <div>标签：{submission.tags}</div>}
                  {submission.summary && <div>摘要：{submission.summary}</div>}
                  {submission.content && (
                    <div className="submission-content">{submission.content}</div>
                  )}
                  {images.length > 0 && (
                    <div className="submission-images">
                      {images.map((image) => (
                        <img
                          key={image.url}
                          src={image.url}
                          alt={image.name}
                          referrerPolicy="no-referrer"
                          title={image.name}
                        />
                      ))}
                    </div>
                  )}
                  <div className="settings-actions">
                    <button
                      className="btn btn-ghost"
                      onClick={() => addSubmissionAttachment(submission)}
                    >
                      添加到对话
                    </button>
                    {submission.sourceUrl && (
                      <button
                        className="btn btn-ghost"
                        onClick={() => {
                          void navigator.clipboard.writeText(submission.sourceUrl as string)
                          showToast('已复制投稿链接')
                        }}
                      >
                        复制链接
                      </button>
                    )}
                  </div>
                </div>
              </details>
            )
          })}
        </>
      )}
    </Panel>
  )
}
