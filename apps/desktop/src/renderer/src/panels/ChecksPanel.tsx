import Panel from '../components/Panel'
import { useWorkbench } from '../store/workbench'

export default function ChecksPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const runChecks = useWorkbench((s) => s.runChecks)
  const checks = project?.checks ?? []

  return (
    <Panel
      id="checks"
      title="检查"
      actions={
        <button className="btn btn-ghost" onClick={() => void runChecks()}>
          运行
        </button>
      }
    >
      {checks.length === 0 && (
        <div className="empty">尚未运行检查。程序化检查与视觉检查分开执行。</div>
      )}
      {checks.map((check) => (
        <div key={check.id} className="list-row" title={check.message}>
          <span
            className={`badge ${
              check.severity === 'error' ? 'error' : check.severity === 'warning' ? 'warn' : ''
            }`}
          >
            {check.severity === 'error' ? '错误' : check.severity === 'warning' ? '警告' : '提示'}
          </span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {check.message}
          </span>
        </div>
      ))}
    </Panel>
  )
}
