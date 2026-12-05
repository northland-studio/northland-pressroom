import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  Download,
  Lock,
  Redo2,
  Save,
  Send,
  Trash2,
  Undo2,
  Unlock
} from 'lucide-react'
import type { RegionType } from '@pressroom/publication-schema'
import { canRedo, canUndo, updateElement } from '@pressroom/publication-schema'
import { activePageOf, useWorkbench, type AlignMode } from '../store/workbench'

const REGION_TYPES: { id: RegionType; label: string }[] = [
  { id: 'agent_workspace', label: 'Agent 工作区' },
  { id: 'static', label: '静态底图' },
  { id: 'program_field', label: '程序字段' },
  { id: 'human_locked', label: '人工锁定' }
]

const ALIGNMENTS: { mode: AlignMode; title: string; icon: JSX.Element }[] = [
  { mode: 'left', title: '左对齐', icon: <AlignStartVertical size={14} /> },
  { mode: 'center', title: '水平居中', icon: <AlignCenterVertical size={14} /> },
  { mode: 'right', title: '右对齐', icon: <AlignEndVertical size={14} /> },
  { mode: 'top', title: '顶对齐', icon: <AlignStartHorizontal size={14} /> },
  { mode: 'middle', title: '垂直居中', icon: <AlignCenterHorizontal size={14} /> },
  { mode: 'bottom', title: '底对齐', icon: <AlignEndHorizontal size={14} /> }
]

export default function ControlBar(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const activePageId = useWorkbench((s) => s.activePageId)
  const selection = useWorkbench((s) => s.selection)
  const selectedRegionId = useWorkbench((s) => s.selectedRegionId)
  const zoom = useWorkbench((s) => s.zoom)
  const siteBusy = useWorkbench((s) => s.siteBusy)
  const undoAction = useWorkbench((s) => s.undoAction)
  const redoAction = useWorkbench((s) => s.redoAction)
  const saveProject = useWorkbench((s) => s.saveProject)
  const moveElementTo = useWorkbench((s) => s.moveElementTo)
  const resizeElementTo = useWorkbench((s) => s.resizeElementTo)
  const setRegionType = useWorkbench((s) => s.setRegionType)
  const toggleRegionLock = useWorkbench((s) => s.toggleRegionLock)
  const deleteSelectedRegion = useWorkbench((s) => s.deleteSelectedRegion)
  const alignSelected = useWorkbench((s) => s.alignSelected)
  const setZoom = useWorkbench((s) => s.setZoom)
  const publishIssue = useWorkbench((s) => s.publishIssue)
  const showToast = useWorkbench((s) => s.showToast)

  const page = activePageOf(project, activePageId)
  const element = page?.elements.find((item) => item.id === selection[0])
  const region = page?.regions.find((item) => item.id === selectedRegionId)

  const exportFile = async (format: 'png' | 'pdf'): Promise<void> => {
    if (!project) return
    try {
      if (format === 'png') {
        const result = await window.pressroom.project.exportPng(project)
        if (!result) return
        showToast(
          result.filePaths.length > 1
            ? `已导出 ${result.filePaths.length} 个文件`
            : `已导出 ${result.filePaths[0] ?? ''}`
        )
        return
      }
      const result = await window.pressroom.project.exportPdf(project)
      if (result) showToast(`已导出 ${result.filePath}`)
    } catch (error) {
      showToast((error as Error).message)
    }
  }

  return (
    <div className="controlbar">
      <div className="group">
        <button
          className="icon-btn"
          title="撤销 (Ctrl+Z)"
          disabled={!project || !canUndo(project)}
          onClick={undoAction}
        >
          <Undo2 size={14} />
        </button>
        <button
          className="icon-btn"
          title="重做 (Ctrl+Shift+Z)"
          disabled={!project || !canRedo(project)}
          onClick={redoAction}
        >
          <Redo2 size={14} />
        </button>
        <button
          className="icon-btn"
          title="保存 (Ctrl+S)"
          disabled={!project}
          onClick={() => void saveProject()}
        >
          <Save size={14} />
        </button>
      </div>

      {element && (
        <div className="group">
          <span className="ctrl-label">X</span>
          <input
            className="ctrl-input"
            type="number"
            value={Math.round(element.x)}
            onChange={(event) => moveElementTo(element.id, Number(event.target.value), element.y)}
          />
          <span className="ctrl-label">Y</span>
          <input
            className="ctrl-input"
            type="number"
            value={Math.round(element.y)}
            onChange={(event) => moveElementTo(element.id, element.x, Number(event.target.value))}
          />
          <span className="ctrl-label">宽</span>
          <input
            className="ctrl-input"
            type="number"
            value={Math.round(element.width)}
            onChange={(event) =>
              resizeElementTo(element.id, Number(event.target.value), element.height)
            }
          />
          <span className="ctrl-label">高</span>
          <input
            className="ctrl-input"
            type="number"
            value={Math.round(element.height)}
            onChange={(event) =>
              resizeElementTo(element.id, element.width, Number(event.target.value))
            }
          />
          <span className="ctrl-label">字号</span>
          <input
            className="ctrl-input"
            type="number"
            min={1}
            value={element.style.fontSize ?? 16}
            onChange={(event) => {
              const fontSize = Number(event.target.value)
              // 输入框被清空时 Number('') 是 0：非法值不写入项目
              if (!project || !page || !Number.isFinite(fontSize) || fontSize <= 0) return
              useWorkbench
                .getState()
                .apply(
                  updateElement(
                    project,
                    element.id,
                    { style: { ...element.style, fontSize } },
                    'manual',
                    page.id
                  )
                )
            }}
          />
        </div>
      )}

      {region && !element && (
        <div className="group">
          <span className="ctrl-label">区域</span>
          <select
            className="ctrl-select"
            value={region.type}
            onChange={(event) => setRegionType(region.id, event.target.value as RegionType)}
          >
            {REGION_TYPES.map((type) => (
              <option key={type.id} value={type.id}>
                {type.label}
              </option>
            ))}
          </select>
          <button
            className="icon-btn"
            title={region.locked ? '解锁区域' : '锁定区域'}
            onClick={() => toggleRegionLock(region.id)}
          >
            {region.locked ? <Lock size={14} /> : <Unlock size={14} />}
          </button>
          <button className="icon-btn" title="删除区域" onClick={deleteSelectedRegion}>
            <Trash2 size={14} />
          </button>
        </div>
      )}

      {selection.length > 1 && (
        <div className="group">
          {ALIGNMENTS.map((item) => (
            <button
              key={item.mode}
              className="icon-btn"
              title={item.title}
              onClick={() => alignSelected(item.mode)}
            >
              {item.icon}
            </button>
          ))}
        </div>
      )}

      <div className="spacer" />

      <div className="group">
        <button className="icon-btn" title="缩小" onClick={() => setZoom(zoom / 1.25)}>
          −
        </button>
        <span className="ctrl-label" style={{ minWidth: 38, textAlign: 'center' }}>
          {Math.round(zoom * 100)}%
        </span>
        <button className="icon-btn" title="放大" onClick={() => setZoom(zoom * 1.25)}>
          +
        </button>
      </div>

      <div className="group">
        <button
          className="btn btn-ghost"
          disabled={!project}
          onClick={() => void exportFile('png')}
        >
          <Download size={13} />
          PNG
        </button>
        <button
          className="btn btn-ghost"
          disabled={!project}
          onClick={() => void exportFile('pdf')}
        >
          <Download size={13} />
          PDF
        </button>
        <button
          className="btn btn-primary"
          disabled={!project || siteBusy}
          onClick={() => void publishIssue()}
        >
          <Send size={13} />
          {project?.metadata.publishedPostId ? '重新发布' : '发布'}
        </button>
      </div>
    </div>
  )
}
