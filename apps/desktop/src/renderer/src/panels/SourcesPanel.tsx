import Panel from '../components/Panel'
import { useWorkbench } from '../store/workbench'

export default function SourcesPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const refs = project?.sourceRefs ?? []

  return (
    <Panel id="sources" title="来源引用">
      {refs.length === 0 && <div className="empty">Agent 引用投稿或知识库时会在这里登记来源。</div>}
      {refs.map((ref) => (
        <div key={ref.id} className="list-row" title={ref.url ?? ref.excerpt ?? ''}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {ref.title}
          </span>
          <span className={`badge ${ref.reliability === 'unverified' ? 'warn' : 'ok'}`}>
            {ref.reliability === 'unverified' ? '未核实' : '已核实'}
          </span>
        </div>
      ))}
    </Panel>
  )
}
