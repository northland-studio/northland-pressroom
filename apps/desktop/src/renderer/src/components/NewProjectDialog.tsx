import { useMemo, useState } from 'react'
import { DEFAULT_DPI, PAPER_PRESETS, mmToPx } from '../lib/paper'
import { useWorkbench } from '../store/workbench'

/** 新建项目对话框：页面尺寸只在这里设定，创建后锁定 */
export default function NewProjectDialog(): JSX.Element | null {
  const open = useWorkbench((s) => s.newProjectOpen)
  const setOpen = useWorkbench((s) => s.setNewProjectOpen)
  const createProject = useWorkbench((s) => s.createProject)
  const showToast = useWorkbench((s) => s.showToast)

  const [title, setTitle] = useState('玄剑周报')
  const [issue, setIssue] = useState('issue-001')
  const [presetId, setPresetId] = useState('a4')
  const [unit, setUnit] = useState<'mm' | 'px'>('mm')
  const [width, setWidth] = useState(210)
  const [height, setHeight] = useState(297)
  const [dpi, setDpi] = useState(DEFAULT_DPI)

  const pixelSize = useMemo(() => {
    if (unit === 'px') return { width: Math.round(width), height: Math.round(height) }
    return { width: mmToPx(width, dpi), height: mmToPx(height, dpi) }
  }, [unit, width, height, dpi])

  if (!open) return null

  const onPresetChange = (id: string): void => {
    setPresetId(id)
    const preset = PAPER_PRESETS.find((item) => item.id === id)
    if (!preset || preset.id === 'custom') return
    if (unit === 'mm') {
      setWidth(preset.widthMm)
      setHeight(preset.heightMm)
    } else {
      setWidth(mmToPx(preset.widthMm, dpi))
      setHeight(mmToPx(preset.heightMm, dpi))
    }
  }

  const submit = async (): Promise<void> => {
    if (!title.trim()) {
      showToast('请填写标题')
      return
    }
    if (pixelSize.width < 100 || pixelSize.height < 100) {
      showToast('页面尺寸过小')
      return
    }
    try {
      await createProject({
        title: title.trim(),
        issue: issue.trim() || undefined,
        canvas: { width: pixelSize.width, height: pixelSize.height, unit: 'px', dpi }
      })
    } catch (error) {
      showToast((error as Error).message)
    }
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 100
      }}
      onPointerDown={() => setOpen(false)}
    >
      <div
        style={{
          width: 420,
          padding: 18,
          background: 'var(--chrome-2)',
          border: '1px solid var(--line-soft)',
          borderRadius: 8,
          boxShadow: '0 20px 60px rgba(0,0,0,0.6)'
        }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <h2 style={{ fontSize: 14, marginBottom: 12 }}>新建项目</h2>

        <div className="field">
          <label>标题</label>
          <input value={title} onChange={(event) => setTitle(event.target.value)} />
        </div>
        <div className="field">
          <label>期号</label>
          <input value={issue} onChange={(event) => setIssue(event.target.value)} />
        </div>
        <div className="field">
          <label>纸张</label>
          <select value={presetId} onChange={(event) => onPresetChange(event.target.value)}>
            {PAPER_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>单位</label>
          <select
            value={unit}
            onChange={(event) => setUnit(event.target.value as 'mm' | 'px')}
            style={{ flex: 'none', width: 80 }}
          >
            <option value="mm">毫米</option>
            <option value="px">像素</option>
          </select>
          <input
            type="number"
            value={width}
            onChange={(event) => {
              setPresetId('custom')
              setWidth(Number(event.target.value))
            }}
          />
          <span style={{ color: 'var(--text-3)' }}>×</span>
          <input
            type="number"
            value={height}
            onChange={(event) => {
              setPresetId('custom')
              setHeight(Number(event.target.value))
            }}
          />
        </div>
        <div className="field">
          <label>分辨率</label>
          <input
            type="number"
            value={dpi}
            onChange={(event) => setDpi(Number(event.target.value) || DEFAULT_DPI)}
          />
          <span style={{ color: 'var(--text-3)' }}>DPI</span>
        </div>

        <div className="empty" style={{ padding: '4px 0 12px' }}>
          实际画布：{pixelSize.width} × {pixelSize.height} px（创建后不可修改）
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => setOpen(false)}>
            取消
          </button>
          <button className="btn btn-primary" onClick={() => void submit()}>
            创建并选择保存位置
          </button>
        </div>
      </div>
    </div>
  )
}
