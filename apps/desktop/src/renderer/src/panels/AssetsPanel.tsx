import Panel from '../components/Panel'
import { activePageOf, useWorkbench } from '../store/workbench'

export default function AssetsPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const activePageId = useWorkbench((s) => s.activePageId)
  const importBackground = useWorkbench((s) => s.importBackground)
  const setBackgroundOpacity = useWorkbench((s) => s.setBackgroundOpacity)
  const removeBackground = useWorkbench((s) => s.removeBackground)
  const assets = project?.assets ?? []
  const background = activePageOf(project, activePageId)?.background

  return (
    <Panel id="assets" title="素材">
      <div className="field">
        <label>底图</label>
        <button
          className="btn btn-ghost"
          disabled={!project}
          onClick={() => void importBackground()}
        >
          导入底图…
        </button>
        {background && (
          <button className="btn btn-danger" onClick={removeBackground}>
            移除
          </button>
        )}
      </div>

      {background && (
        <>
          <div className="empty" style={{ padding: '0 0 6px' }}>
            当前底图 {background.width} × {background.height} px
          </div>
          <div className="field">
            <label>不透明度</label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={background.opacity ?? 1}
              onChange={(event) => setBackgroundOpacity(Number(event.target.value))}
            />
          </div>
        </>
      )}

      {!background && (
        <div className="empty">导入报纸底图后，可在画布上用「定义区域」划出 Agent 工作区。</div>
      )}

      {assets.length > 0 && (
        <>
          <div className="empty" style={{ padding: '8px 0 4px' }}>
            项目素材（{assets.length}）
          </div>
          {assets.map((asset) => (
            <div key={asset.id} className="list-row">
              <span>{asset.name}</span>
              <span className="meta">
                {asset.width && asset.height ? `${asset.width}×${asset.height}` : asset.type}
              </span>
            </div>
          ))}
        </>
      )}
    </Panel>
  )
}
