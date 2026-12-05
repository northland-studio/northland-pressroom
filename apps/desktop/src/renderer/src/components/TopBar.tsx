import { canRedo, canUndo } from '@pressroom/publication-schema'
import { useWorkbench } from '../store/workbench'

export default function TopBar(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const dirty = useWorkbench((s) => s.dirty)
  const theme = useWorkbench((s) => s.theme)
  const newProject = useWorkbench((s) => s.newProject)
  const openProject = useWorkbench((s) => s.openProject)
  const saveProject = useWorkbench((s) => s.saveProject)
  const undoAction = useWorkbench((s) => s.undoAction)
  const redoAction = useWorkbench((s) => s.redoAction)
  const toggleTheme = useWorkbench((s) => s.toggleTheme)
  const showToast = useWorkbench((s) => s.showToast)
  const siteBusy = useWorkbench((s) => s.siteBusy)
  const publishIssue = useWorkbench((s) => s.publishIssue)
  const unpublishIssue = useWorkbench((s) => s.unpublishIssue)

  const exportFile = async (format: 'png' | 'pdf'): Promise<void> => {
    if (!project) return
    try {
      const result =
        format === 'png'
          ? await window.pressroom.project.exportPng(project)
          : await window.pressroom.project.exportPdf(project)
      if (result) showToast(`已导出 ${result.filePath}`)
    } catch (error) {
      showToast((error as Error).message)
    }
  }

  return (
    <header className="topbar">
      <div className="brand">
        Northland Pressroom<small>北域出版工坊</small>
      </div>
      <div className="divider" />
      <div className="meta">
        {project ? `${project.title}${project.issue ? ` · ${project.issue}` : ''}` : '未打开项目'}
        {dirty ? ' · 未保存' : ''}
      </div>
      <div className="spacer" />
      <button className="btn btn-ghost" onClick={() => void newProject()}>
        新建
      </button>
      <button className="btn btn-ghost" onClick={() => void openProject()}>
        打开
      </button>
      <button className="btn btn-ghost" disabled={!project} onClick={() => void saveProject()}>
        保存
      </button>
      <div className="divider" />
      <button
        className="btn btn-ghost"
        disabled={!project || !canUndo(project)}
        onClick={undoAction}
        title="撤销"
      >
        撤销
      </button>
      <button
        className="btn btn-ghost"
        disabled={!project || !canRedo(project)}
        onClick={redoAction}
        title="重做"
      >
        重做
      </button>
      <div className="divider" />
      <button
        className="btn btn-ghost"
        disabled={!project}
        onClick={() => void exportFile('png')}
        title="导出 PNG"
      >
        PNG
      </button>
      <button
        className="btn btn-ghost"
        disabled={!project}
        onClick={() => void exportFile('pdf')}
        title="导出 PDF"
      >
        PDF
      </button>
      <button
        className="btn btn-accent"
        disabled={!project || siteBusy}
        onClick={() => void publishIssue()}
        title="渲染整版 PNG 并发布到 xuanjian.top"
      >
        {project?.metadata.publishedPostId ? '重新发布' : '发布'}
      </button>
      {project?.metadata.publishedPostId && (
        <button
          className="btn btn-danger"
          disabled={siteBusy}
          onClick={() => void unpublishIssue()}
        >
          下架
        </button>
      )}
      <button className="btn btn-ghost" onClick={toggleTheme} title="切换深色模式">
        {theme === 'light' ? '深色' : '浅色'}
      </button>
    </header>
  )
}
