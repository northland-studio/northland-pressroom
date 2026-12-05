import { Eye, EyeOff, Lock, Unlock } from 'lucide-react'
import { updateElement } from '@pressroom/publication-schema'
import Panel from '../components/Panel'
import { activePageOf, useWorkbench } from '../store/workbench'

export default function LayersPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const activePageId = useWorkbench((s) => s.activePageId)
  const selection = useWorkbench((s) => s.selection)
  const select = useWorkbench((s) => s.select)
  const apply = useWorkbench((s) => s.apply)

  const page = activePageOf(project, activePageId)
  const elements = [...(page?.elements ?? [])].sort((a, b) => b.zIndex - a.zIndex)

  return (
    <Panel id="layers" title="图层">
      {elements.length === 0 && <div className="empty">画布还没有元素。</div>}
      {elements.map((element) => (
        <div
          key={element.id}
          className={`list-row ${selection.includes(element.id) ? 'selected' : ''}`}
          onClick={() => select([element.id], element.regionId)}
        >
          <span style={{ width: 46, color: 'var(--text-3)' }}>{element.type}</span>
          <span
            style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {element.content.slice(0, 28) || '—'}
          </span>
          <button
            className="icon-btn"
            title={element.visible ? '隐藏' : '显示'}
            onClick={(event) => {
              event.stopPropagation()
              if (project && page)
                apply(
                  updateElement(
                    project,
                    element.id,
                    { visible: !element.visible },
                    'manual',
                    page.id
                  )
                )
            }}
          >
            {element.visible ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>
          <button
            className="icon-btn"
            title={element.locked ? '解锁' : '锁定'}
            onClick={(event) => {
              event.stopPropagation()
              if (project && page)
                apply(
                  updateElement(project, element.id, { locked: !element.locked }, 'manual', page.id)
                )
            }}
          >
            {element.locked ? <Lock size={13} /> : <Unlock size={13} />}
          </button>
        </div>
      ))}
    </Panel>
  )
}
