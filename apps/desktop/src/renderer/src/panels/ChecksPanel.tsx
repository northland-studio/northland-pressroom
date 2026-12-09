import Panel from '../components/Panel'
import { useWorkbench } from '../store/workbench'

export default function ChecksPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const runChecks = useWorkbench((s) => s.runChecks)
  const select = useWorkbench((s) => s.select)
  const setActivePage = useWorkbench((s) => s.setActivePage)
  const checks = project?.checks ?? []

  const pageName = (pageId?: string): string => {
    if (!pageId) return '项目级'
    return project?.pages.find((page) => page.id === pageId)?.name ?? pageId
  }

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
      {checks.map((check) => {
        const locatable = (check.elementIds?.length ?? 0) > 0 || (check.regionIds?.length ?? 0) > 0
        return (
          <details key={check.id} className="check-item">
            <summary className="list-row" title={check.message}>
              <span
                className={`badge ${
                  check.severity === 'error' ? 'error' : check.severity === 'warning' ? 'warn' : ''
                }`}
              >
                {check.severity === 'error'
                  ? '错误'
                  : check.severity === 'warning'
                    ? '警告'
                    : '提示'}
              </span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {check.message}
              </span>
            </summary>
            <div className="check-detail">
              <div>类型：{check.kind}</div>
              <div>来源：{check.source === 'vision' ? '视觉检查' : '程序化检查'}</div>
              <div>页面：{pageName(check.pageId)}</div>
              {check.elementIds && check.elementIds.length > 0 && (
                <div>元素：{check.elementIds.join('、')}</div>
              )}
              {check.regionIds && check.regionIds.length > 0 && (
                <div>选区：{check.regionIds.join('、')}</div>
              )}
              <div>时间：{new Date(check.createdAt).toLocaleString('zh-CN')}</div>
              {locatable && (
                <button
                  className="btn btn-ghost"
                  onClick={() => {
                    if (check.pageId) setActivePage(check.pageId)
                    select(check.elementIds ?? [], check.regionIds?.[0] ?? null)
                  }}
                >
                  定位
                </button>
              )}
            </div>
          </details>
        )
      })}
    </Panel>
  )
}
