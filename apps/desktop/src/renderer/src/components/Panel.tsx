import { ChevronDown, ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { useWorkbench } from '../store/workbench'
import type { PanelId } from '../lib/workspace'

interface PanelProps {
  id: PanelId
  title: string
  actions?: ReactNode
  children: ReactNode
  /** 占据停靠区剩余高度：面板内部自行滚动（Agent 面板用） */
  fill?: boolean
}

/** 可折叠面板：点击标题栏切换收起/展开 */
export default function Panel({ id, title, actions, children, fill }: PanelProps): JSX.Element {
  const collapsed = useWorkbench((s) => s.layout.collapsed[id])
  const toggle = useWorkbench((s) => s.togglePanelCollapse)

  return (
    <section className={`panel ${fill ? 'fill' : ''} ${collapsed ? 'collapsed' : ''}`}>
      <header className="panel-header" onClick={() => toggle(id)}>
        <span className="chevron">
          {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
        </span>
        <span className="title">{title}</span>
        {actions && (
          <span className="actions" onClick={(event) => event.stopPropagation()}>
            {actions}
          </span>
        )}
      </header>
      {!collapsed && <div className="panel-body">{children}</div>}
    </section>
  )
}
