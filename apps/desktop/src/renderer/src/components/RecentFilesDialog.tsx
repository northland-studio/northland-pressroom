import { useState } from 'react'
import { useWorkbench } from '../store/workbench'

interface RecentFilesDialogProps {
  onClose: () => void
}

function fileNameOf(filePath: string): string {
  const parts = filePath.split(/[\\/]/)
  return parts[parts.length - 1] || filePath
}

/** 近期打开的项目：勾选后可批量移除，单击行直接打开 */
export default function RecentFilesDialog({ onClose }: RecentFilesDialogProps): JSX.Element {
  const settings = useWorkbench((s) => s.settings)
  const setRecentFiles = useWorkbench((s) => s.setRecentFiles)
  const openProjectPath = useWorkbench((s) => s.openProjectPath)
  const showToast = useWorkbench((s) => s.showToast)
  const [checked, setChecked] = useState<string[]>([])

  const files = settings.recentFiles
  const toggle = (path: string): void => {
    setChecked((prev) =>
      prev.includes(path) ? prev.filter((item) => item !== path) : [...prev, path]
    )
  }

  const open = async (path: string): Promise<void> => {
    try {
      await openProjectPath(path)
      onClose()
    } catch (error) {
      showToast(`无法打开：${(error as Error).message}`)
    }
  }

  return (
    <div className="settings-overlay" onPointerDown={onClose}>
      <div
        className="settings-dialog recent-dialog"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="settings-header">
          <h2>近期打开的文件</h2>
        </div>
        <div className="settings-body">
          {files.length === 0 && <div className="empty">还没有打开过项目。</div>}
          {files.map((path) => (
            <label key={path} className="recent-row">
              <input
                type="checkbox"
                checked={checked.includes(path)}
                onChange={() => toggle(path)}
              />
              <button className="recent-name" title={path} onClick={() => void open(path)}>
                {fileNameOf(path)}
              </button>
              <span className="recent-path" title={path}>
                {path}
              </span>
            </label>
          ))}
        </div>
        <div className="settings-footer">
          <button
            className="btn btn-ghost"
            disabled={checked.length === 0}
            onClick={() =>
              void setRecentFiles(files.filter((path) => !checked.includes(path))).then(() =>
                setChecked([])
              )
            }
          >
            移除所选
          </button>
          <button
            className="btn btn-ghost"
            disabled={files.length === 0}
            onClick={() => void setRecentFiles([]).then(() => setChecked([]))}
          >
            清空记录
          </button>
          <span className="spacer" />
          <button className="btn btn-primary" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}
