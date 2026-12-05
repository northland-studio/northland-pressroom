import { activePageOf, useWorkbench } from '../store/workbench'

export default function StatusBar(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const activePageId = useWorkbench((s) => s.activePageId)
  const selection = useWorkbench((s) => s.selection)
  const zoom = useWorkbench((s) => s.zoom)
  const dirty = useWorkbench((s) => s.dirty)
  const agentRunning = useWorkbench((s) => s.agentRunning)
  const humanControl = useWorkbench((s) => s.humanControl)
  const hasApiKey = useWorkbench((s) => s.hasApiKey)
  const siteUser = useWorkbench((s) => s.siteUser)

  const page = activePageOf(project, activePageId)
  const pageIndex = project && page ? project.pages.indexOf(page) + 1 : 0

  return (
    <footer className="statusbar">
      <span className="item">
        <span className={`dot ${agentRunning ? 'running' : ''}`} />
        {humanControl ? '人工接管中' : agentRunning ? 'Agent 运行中' : 'Agent 空闲'}
      </span>
      <span className="item">
        <span className={`dot ${hasApiKey ? 'ok' : ''}`} />
        {hasApiKey ? '模型已配置' : '未配置模型 Key'}
      </span>
      {siteUser && (
        <span className="item">
          {siteUser.avatar && (
            <img className="avatar" src={siteUser.avatar} alt="" referrerPolicy="no-referrer" />
          )}
          已登录：{siteUser.nickname}
        </span>
      )}
      <span className="spacer" />
      {project && page && (
        <>
          <span className="item">
            第 {pageIndex} / {project.pages.length} 页
          </span>
          <span className="item">
            画布 {page.canvas.width} × {page.canvas.height}
            {page.canvas.dpi ? ` · ${page.canvas.dpi} DPI` : ''}
          </span>
          <span className="item">元素 {page.elements.length}</span>
          <span className="item">区域 {page.regions.length}</span>
          <span className="item">选中 {selection.length}</span>
        </>
      )}
      <span className="item">{Math.round(zoom * 100)}%</span>
      <span className="item">{dirty ? '未保存' : '已保存'}</span>
    </footer>
  )
}
