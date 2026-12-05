import Panel from '../components/Panel'
import { useWorkbench } from '../store/workbench'

export default function HistoryPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const entries = project?.history.entries ?? []
  const cursor = project?.history.cursor ?? -1

  return (
    <Panel id="history" title="历史">
      {entries.length === 0 && <div className="empty">暂无历史记录。</div>}
      {[...entries].reverse().map((entry, index) => {
        const position = entries.length - 1 - index
        return (
          <div
            key={entry.id}
            className="list-row"
            style={{ opacity: position > cursor ? 0.45 : 1 }}
            title={entry.at}
          >
            <span className="badge">
              {entry.source === 'manual'
                ? '人工'
                : entry.source === 'agent'
                  ? 'Agent'
                  : 'Agent 批量'}
            </span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {entry.label}
            </span>
            <span className="meta">{entry.at.slice(11, 19)}</span>
          </div>
        )
      })}
    </Panel>
  )
}
