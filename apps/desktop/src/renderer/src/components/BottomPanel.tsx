import { useEffect, useState } from 'react'
import type { RegionType } from '@pressroom/publication-schema'
import { useWorkbench, type BottomTab } from '../store/workbench'

const TABS: { id: BottomTab; label: string }[] = [
  { id: 'layers', label: '图层' },
  { id: 'pages', label: '页面' },
  { id: 'properties', label: '属性' },
  { id: 'checks', label: '检查' },
  { id: 'history', label: '历史' },
  { id: 'preview', label: '预览' }
]

const REGION_TYPES: RegionType[] = ['agent_workspace', 'static', 'program_field', 'human_locked']

export default function BottomPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const bottomTab = useWorkbench((s) => s.bottomTab)
  const selection = useWorkbench((s) => s.selection)
  const selectedRegionId = useWorkbench((s) => s.selectedRegionId)
  const setBottomTab = useWorkbench((s) => s.setBottomTab)
  const select = useWorkbench((s) => s.select)
  const setRegionType = useWorkbench((s) => s.setRegionType)
  const toggleRegionLock = useWorkbench((s) => s.toggleRegionLock)
  const deleteSelectedRegion = useWorkbench((s) => s.deleteSelectedRegion)
  const updateElementContent = useWorkbench((s) => s.updateElementContent)
  const moveElementTo = useWorkbench((s) => s.moveElementTo)
  const resizeElementTo = useWorkbench((s) => s.resizeElementTo)
  const runChecks = useWorkbench((s) => s.runChecks)
  const [preview, setPreview] = useState<{ html: string; width: number; height: number } | null>(
    null
  )

  useEffect(() => {
    if (bottomTab !== 'preview' || !project) return
    let cancelled = false
    void window.pressroom.project
      .previewHtml(project)
      .then((result) => {
        if (!cancelled) setPreview(result)
      })
      .catch(() => {
        if (!cancelled) setPreview(null)
      })
    return () => {
      cancelled = true
    }
  }, [bottomTab, project])

  const selectedElement = project?.elements.find((e) => e.id === selection[0])
  const selectedRegion = project?.regions.find((r) => r.id === selectedRegionId)

  return (
    <section className="bottom">
      <div className="tabs">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            className={`tab ${bottomTab === tab.id ? 'active' : ''}`}
            onClick={() => setBottomTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="panel-body">
        {!project && <div className="empty">未打开项目。</div>}

        {project && bottomTab === 'layers' && (
          <table className="table">
            <thead>
              <tr>
                <th>类型</th>
                <th>内容</th>
                <th>区域</th>
                <th>锁定</th>
              </tr>
            </thead>
            <tbody>
              {[...project.elements]
                .sort((a, b) => b.zIndex - a.zIndex)
                .map((element) => (
                  <tr
                    key={element.id}
                    onClick={() => select([element.id], element.regionId)}
                    style={{
                      background: selection.includes(element.id)
                        ? 'var(--primary-light)'
                        : undefined,
                      cursor: 'pointer'
                    }}
                  >
                    <td>{element.type}</td>
                    <td>{element.content.slice(0, 40)}</td>
                    <td>{element.regionId ?? '—'}</td>
                    <td>{element.locked ? '是' : ''}</td>
                  </tr>
                ))}
              {project.elements.length === 0 && (
                <tr>
                  <td colSpan={4} className="empty">
                    画布还没有元素。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}

        {project && bottomTab === 'pages' && (
          <div className="empty">
            第 1 页 · {project.canvas.width} × {project.canvas.height} {project.canvas.unit}
            {project.canvas.dpi ? ` · ${project.canvas.dpi} DPI` : ''}
          </div>
        )}

        {project && bottomTab === 'properties' && !selectedElement && !selectedRegion && (
          <div className="empty">选中画布上的元素或区域后在此编辑属性。</div>
        )}

        {project && bottomTab === 'properties' && selectedElement && (
          <div>
            <div className="field">
              <label>内容</label>
              <textarea
                rows={2}
                value={selectedElement.content}
                onChange={(event) => updateElementContent(selectedElement.id, event.target.value)}
              />
            </div>
            <div className="field">
              <label>位置</label>
              <input
                type="number"
                value={selectedElement.x}
                onChange={(event) =>
                  moveElementTo(selectedElement.id, Number(event.target.value), selectedElement.y)
                }
              />
              <input
                type="number"
                value={selectedElement.y}
                onChange={(event) =>
                  moveElementTo(selectedElement.id, selectedElement.x, Number(event.target.value))
                }
              />
            </div>
            <div className="field">
              <label>尺寸</label>
              <input
                type="number"
                value={selectedElement.width}
                onChange={(event) =>
                  resizeElementTo(
                    selectedElement.id,
                    Number(event.target.value),
                    selectedElement.height
                  )
                }
              />
              <input
                type="number"
                value={selectedElement.height}
                onChange={(event) =>
                  resizeElementTo(
                    selectedElement.id,
                    selectedElement.width,
                    Number(event.target.value)
                  )
                }
              />
            </div>
          </div>
        )}

        {project && bottomTab === 'properties' && !selectedElement && selectedRegion && (
          <div>
            <div className="field">
              <label>区域类型</label>
              <select
                value={selectedRegion.type}
                onChange={(event) =>
                  setRegionType(selectedRegion.id, event.target.value as RegionType)
                }
              >
                {REGION_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>锁定</label>
              <button className="btn btn-ghost" onClick={() => toggleRegionLock(selectedRegion.id)}>
                {selectedRegion.locked ? '解锁' : '锁定'}
              </button>
              <button className="btn btn-danger" onClick={deleteSelectedRegion}>
                删除区域
              </button>
            </div>
          </div>
        )}

        {project && bottomTab === 'checks' && (
          <>
            <div className="field">
              <button className="btn btn-primary" onClick={() => void runChecks()}>
                运行程序化检查
              </button>
              <span className="empty">与视觉检查分离；视觉检查由 Agent 触发。</span>
            </div>
            {project.checks.length === 0 && <div className="empty">尚未运行检查。</div>}
            {project.checks.map((check) => (
              <div key={check.id} className="timeline-item">
                <span className="dot" />
                <div>
                  <div className="title">
                    {check.kind}{' '}
                    <span className={`badge ${check.severity === 'error' ? 'warn' : ''}`}>
                      {check.severity}
                    </span>
                  </div>
                  <div className="detail">{check.message}</div>
                </div>
              </div>
            ))}
          </>
        )}

        {project && bottomTab === 'history' && (
          <table className="table">
            <thead>
              <tr>
                <th>时间</th>
                <th>来源</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {project.history.entries.map((entry, index) => (
                <tr
                  key={entry.id}
                  style={{
                    opacity: index > project.history.cursor ? 0.45 : 1
                  }}
                >
                  <td>{entry.at.slice(11, 19)}</td>
                  <td>{entry.source}</td>
                  <td>{entry.label}</td>
                </tr>
              ))}
              {project.history.entries.length === 0 && (
                <tr>
                  <td colSpan={3} className="empty">
                    暂无历史记录。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}

        {project && bottomTab === 'preview' && (
          <>
            {!preview && <div className="empty">正在生成渲染预览…</div>}
            {preview && (
              <iframe
                title="渲染预览"
                srcDoc={preview.html}
                style={{
                  width: '100%',
                  height: 360,
                  border: '1px solid var(--line)',
                  borderRadius: 8,
                  background: '#fff'
                }}
              />
            )}
          </>
        )}
      </div>
    </section>
  )
}
