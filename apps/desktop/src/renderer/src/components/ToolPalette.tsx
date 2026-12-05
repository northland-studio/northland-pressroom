import {
  Frame,
  Image as ImageIcon,
  Minus,
  MousePointer,
  Square,
  Type,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { useWorkbench, type Tool } from '../store/workbench'

const TOOLS: { id: Tool; label: string; icon: JSX.Element }[] = [
  { id: 'select', label: '选择工具 (V)', icon: <MousePointer size={16} /> },
  { id: 'text', label: '文本框 (T)', icon: <Type size={16} /> },
  { id: 'image', label: '图片框 (F)', icon: <ImageIcon size={16} /> },
  { id: 'rect', label: '矩形 (M)', icon: <Square size={16} /> },
  { id: 'line', label: '线条 (\\)', icon: <Minus size={16} /> },
  { id: 'region', label: '定义区域 (R)', icon: <Frame size={16} /> }
]

export default function ToolPalette(): JSX.Element {
  const tool = useWorkbench((s) => s.tool)
  const setTool = useWorkbench((s) => s.setTool)
  const zoom = useWorkbench((s) => s.zoom)
  const setZoom = useWorkbench((s) => s.setZoom)

  return (
    <nav className="toolpalette">
      {TOOLS.map((item) => (
        <button
          key={item.id}
          className={`tool-btn ${tool === item.id ? 'active' : ''}`}
          title={item.label}
          onClick={() => setTool(item.id)}
        >
          {item.icon}
        </button>
      ))}
      <span className="sep" />
      <button className="tool-btn" title="放大" onClick={() => setZoom(zoom * 1.25)}>
        <ZoomIn size={16} />
      </button>
      <button className="tool-btn" title="缩小" onClick={() => setZoom(zoom / 1.25)}>
        <ZoomOut size={16} />
      </button>
    </nav>
  )
}
