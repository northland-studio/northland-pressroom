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
          <div className="empty">投稿列表在站点集成阶段接入（xuanjian.top 投稿中心）。</div>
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
