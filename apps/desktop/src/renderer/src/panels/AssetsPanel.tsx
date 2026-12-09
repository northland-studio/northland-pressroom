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
            <details key={asset.id} className="asset-item">
              <summary className="list-row">
                <span>{asset.name}</span>
                <span className="meta">
                  {asset.width && asset.height ? `${asset.width}×${asset.height}` : asset.type}
                </span>
              </summary>
              <div className="asset-detail">
                {asset.type === 'image' && asset.uri && (
                  <img src={asset.uri} alt={asset.name} referrerPolicy="no-referrer" />
                )}
                <div className="asset-meta">
                  <div>类型：{asset.type}</div>
                  {asset.mimeType && <div>格式：{asset.mimeType}</div>}
                  {asset.width && asset.height && (
                    <div>
                      尺寸：{asset.width} × {asset.height} px
                    </div>
                  )}
                  {asset.size !== undefined && <div>大小：{(asset.size / 1024).toFixed(1)} KB</div>}
                  {asset.sourceRef && <div>来源：{asset.sourceRef}</div>}
                  {asset.uri && (
                    <div className="asset-uri" title={asset.uri}>
                      {asset.uri.startsWith('data:') ? '内联 Base64 图片' : asset.uri}
                    </div>
                  )}
                  <button
                    className="btn btn-ghost"
                    onClick={() => void navigator.clipboard.writeText(asset.uri)}
                  >
                    复制 URI
                  </button>
                </div>
              </div>
            </details>
          ))}
        </>
      )}
    </Panel>
  )
}
