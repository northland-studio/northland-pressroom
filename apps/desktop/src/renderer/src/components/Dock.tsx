import type { ReactNode } from 'react'
import { PANELS, type DockId, type PanelId } from '../lib/workspace'
import { useWorkbench } from '../store/workbench'

interface DockProps {
  dock: DockId
  render: (panel: PanelId) => ReactNode
}

/** 停靠区内容：只渲染当前工作区里可见、且归属该区域的面板 */
export default function Dock({ dock, render }: DockProps): JSX.Element {
  const visible = useWorkbench((s) => s.layout.visible)
  const panels = PANELS.filter((panel) => panel.dock === dock && visible[panel.id])

  return (
    <>
      {panels.map((panel) => (
        <div key={panel.id} style={{ display: 'contents' }}>
          {render(panel.id)}
        </div>
      ))}
    </>
  )
}
