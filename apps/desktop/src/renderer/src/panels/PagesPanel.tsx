import { useState } from 'react'
import Panel from '../components/Panel'
import { activePageOf, useWorkbench } from '../store/workbench'

/** 页面面板：缩略卡片 + 新建 / 复制 / 删除 / 重命名 */
export default function PagesPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const activePageId = useWorkbench((s) => s.activePageId)
  const setActivePage = useWorkbench((s) => s.setActivePage)
  const addPage = useWorkbench((s) => s.addPage)
  const duplicatePage = useWorkbench((s) => s.duplicatePage)
  const deletePage = useWorkbench((s) => s.deletePage)
  const renamePage = useWorkbench((s) => s.renamePage)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  const pages = project?.pages ?? []
  const active = activePageOf(project, activePageId)

  const commitRename = (pageId: string): void => {
    if (draft.trim()) renamePage(pageId, draft.trim())
    setRenaming(null)
    setDraft('')
  }

  return (
    <Panel
      id="pages"
      title="页面"
      actions={
        <button className="btn btn-ghost" disabled={!project} onClick={addPage}>
          新建
        </button>
      }
    >
      {pages.length === 0 && <div className="empty">新建或打开一个项目后在这里管理页面。</div>}

      {pages.map((page, index) => (
        <div
          key={page.id}
          className={`list-row ${active?.id === page.id ? 'selected' : ''}`}
          onClick={() => setActivePage(page.id)}
        >
          <span style={{ width: 26, color: 'var(--text-3)' }}>{index + 1}</span>
          {renaming === page.id ? (
            <input
              autoFocus
              value={draft}
              onClick={(event) => event.stopPropagation()}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => commitRename(page.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitRename(page.id)
                if (event.key === 'Escape') setRenaming(null)
              }}
            />
          ) : (
            <span
              style={{
                flex: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
            >
              {page.name}
            </span>
          )}
          <span className="meta">
            元素 {page.elements.length} · 区域 {page.regions.length}
          </span>
          <button
            className="btn btn-ghost"
            title="重命名"
            onClick={(event) => {
              event.stopPropagation()
              setRenaming(page.id)
              setDraft(page.name)
            }}
          >
            改名
          </button>
          <button
            className="btn btn-ghost"
            title="复制页面"
            onClick={(event) => {
              event.stopPropagation()
              duplicatePage(page.id)
            }}
          >
            复制
          </button>
          <button
            className="btn btn-danger"
            title="删除页面"
            disabled={pages.length <= 1}
            onClick={(event) => {
              event.stopPropagation()
              deletePage(page.id)
            }}
          >
            删除
          </button>
        </div>
      ))}
    </Panel>
  )
}
