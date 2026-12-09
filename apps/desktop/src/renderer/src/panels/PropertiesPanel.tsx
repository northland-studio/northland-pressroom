import { FIELD_TOKENS } from '@pressroom/field-templates'
import type { RegionType } from '@pressroom/publication-schema'
import { updateElement } from '@pressroom/publication-schema'
import FontPicker from '../components/FontPicker'
import Panel from '../components/Panel'
import { activePageOf, useWorkbench } from '../store/workbench'

const REGION_TYPES: { id: RegionType; label: string }[] = [
  { id: 'agent_workspace', label: 'Agent 工作区' },
  { id: 'static', label: '静态底图' },
  { id: 'program_field', label: '程序字段' },
  { id: 'human_locked', label: '人工锁定' }
]

export default function PropertiesPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const activePageId = useWorkbench((s) => s.activePageId)
  const selection = useWorkbench((s) => s.selection)
  const selectedRegionId = useWorkbench((s) => s.selectedRegionId)
  const apply = useWorkbench((s) => s.apply)
  const moveElementTo = useWorkbench((s) => s.moveElementTo)
  const resizeElementTo = useWorkbench((s) => s.resizeElementTo)
  const updateElementContent = useWorkbench((s) => s.updateElementContent)
  const setRegionType = useWorkbench((s) => s.setRegionType)
  const toggleRegionLock = useWorkbench((s) => s.toggleRegionLock)
  const deleteSelectedRegion = useWorkbench((s) => s.deleteSelectedRegion)
  const updateRegionGeometry = useWorkbench((s) => s.updateRegionGeometry)
  const updateElementStyle = useWorkbench((s) => s.updateElementStyle)
  const rotateElementTo = useWorkbench((s) => s.rotateElementTo)
  const reorderElement = useWorkbench((s) => s.reorderElement)
  const addElementAttachment = useWorkbench((s) => s.addElementAttachment)
  const addRegionAttachment = useWorkbench((s) => s.addRegionAttachment)
  const updateMetadata = useWorkbench((s) => s.updateMetadata)

  const page = activePageOf(project, activePageId)
  const element = page?.elements.find((item) => item.id === selection[0])
  const region = page?.regions.find((item) => item.id === selectedRegionId)

  const patchStyle = (patch: Record<string, unknown>): void => {
    if (!project || !page || !element) return
    apply(
      updateElement(
        project,
        element.id,
        { style: { ...element.style, ...patch } },
        'manual',
        page.id
      )
    )
  }

  return (
    <Panel id="properties" title="属性">
      {!element && !region && (
        <>
          <div className="empty" style={{ padding: '0 0 6px' }}>
            刊物信息（未选中元素时显示）
          </div>
          <div className="field">
            <label>标题</label>
            <input
              value={project?.metadata.title ?? ''}
              onChange={(event) => updateMetadata({ title: event.target.value })}
            />
          </div>
          <div className="field">
            <label>期号</label>
            <input
              value={project?.metadata.issue ?? ''}
              onChange={(event) => updateMetadata({ issue: event.target.value })}
            />
          </div>
          <div className="field">
            <label>出版日期</label>
            <input
              type="date"
              value={(project?.metadata.date ?? '').slice(0, 10)}
              onChange={(event) => updateMetadata({ date: `${event.target.value} 00:00:00` })}
            />
          </div>
          <div className="field">
            <label>编辑</label>
            <input
              value={project?.metadata.editor ?? ''}
              onChange={(event) => updateMetadata({ editor: event.target.value })}
            />
          </div>
          <div className="field">
            <label>发布方</label>
            <input
              value={project?.metadata.publisher ?? ''}
              onChange={(event) => updateMetadata({ publisher: event.target.value })}
            />
          </div>
          <div className="empty">出版日期决定程序字段（星期、农历、节气、版次）的取值。</div>
        </>
      )}

      {element && (
        <>
          <div className="field">
            <label>类型</label>
            <span>{element.type}</span>
          </div>
          <div className="field">
            <label>内容</label>
            <textarea
              rows={3}
              value={element.content}
              onChange={(event) => updateElementContent(element.id, event.target.value)}
            />
          </div>
          <div className="field">
            <label>插入字段</label>
            <select
              value=""
              onChange={(event) => {
                if (!event.target.value) return
                updateElementContent(element.id, `${element.content}${event.target.value}`)
              }}
            >
              <option value="">选择程序字段…</option>
              {FIELD_TOKENS.map((token) => (
                <option key={token.token} value={token.token}>
                  {token.label} {token.token}（{token.example}）
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>字体</label>
            <FontPicker
              value={element.style.fontFamily}
              onChange={(family) => patchStyle({ fontFamily: family })}
            />
          </div>
          <div className="field">
            <label>位置</label>
            <input
              type="number"
              value={Math.round(element.x)}
              onChange={(event) => moveElementTo(element.id, Number(event.target.value), element.y)}
            />
            <input
              type="number"
              value={Math.round(element.y)}
              onChange={(event) => moveElementTo(element.id, element.x, Number(event.target.value))}
            />
          </div>
          <div className="field">
            <label>尺寸</label>
            <input
              type="number"
              value={Math.round(element.width)}
              onChange={(event) =>
                resizeElementTo(element.id, Number(event.target.value), element.height)
              }
            />
            <input
              type="number"
              value={Math.round(element.height)}
              onChange={(event) =>
                resizeElementTo(element.id, element.width, Number(event.target.value))
              }
            />
          </div>
          <div className="field">
            <label>样式</label>
            <input
              type="number"
              min={1}
              value={element.style.fontSize ?? 16}
              onChange={(event) => {
                const fontSize = Number(event.target.value)
                // 输入框被清空时 Number('') 是 0：非法值不写入项目
                if (!Number.isFinite(fontSize) || fontSize <= 0) return
                patchStyle({ fontSize })
              }}
            />
            <input
              type="color"
              value={element.style.color ?? '#0a1b33'}
              onChange={(event) => patchStyle({ color: event.target.value })}
            />
          </div>
          <div className="field">
            <label>对齐</label>
            <select
              value={element.style.textAlign ?? 'left'}
              onChange={(event) => patchStyle({ textAlign: event.target.value })}
            >
              <option value="left">左对齐</option>
              <option value="center">居中</option>
              <option value="right">右对齐</option>
              <option value="justify">两端对齐</option>
            </select>
          </div>
          <div className="field">
            <label>行距 / 字距</label>
            <input
              type="number"
              step={0.1}
              min={0.8}
              max={3}
              title="行距（倍数）"
              value={element.style.lineHeight ?? 1.2}
              onChange={(event) => {
                const lineHeight = Number(event.target.value)
                if (!Number.isFinite(lineHeight) || lineHeight < 0.8 || lineHeight > 3) return
                updateElementStyle(element.id, { lineHeight })
              }}
            />
            <input
              type="number"
              step={0.5}
              min={-5}
              max={20}
              title="字距（px）"
              value={element.style.letterSpacing ?? 0}
              onChange={(event) => {
                const letterSpacing = Number(event.target.value)
                if (!Number.isFinite(letterSpacing) || letterSpacing < -5 || letterSpacing > 20)
                  return
                updateElementStyle(element.id, { letterSpacing })
              }}
            />
          </div>
          <div className="field">
            <label>旋转</label>
            <input
              type="number"
              min={-180}
              max={180}
              step={1}
              value={element.rotation}
              onChange={(event) => rotateElementTo(element.id, Number(event.target.value))}
            />
            <span style={{ color: 'var(--text-3)' }}>°</span>
            <button
              className="btn btn-ghost"
              onClick={() => rotateElementTo(element.id, 0)}
              title="恢复水平"
            >
              归零
            </button>
          </div>
          <div className="field">
            <label>描边</label>
            <input
              type="number"
              min={0}
              max={10}
              step={0.5}
              title="描边宽度（px）"
              value={element.style.textStrokeWidth ?? 0}
              onChange={(event) => {
                const textStrokeWidth = Number(event.target.value)
                if (
                  !Number.isFinite(textStrokeWidth) ||
                  textStrokeWidth < 0 ||
                  textStrokeWidth > 10
                ) {
                  return
                }
                updateElementStyle(element.id, { textStrokeWidth })
              }}
            />
            <input
              type="color"
              value={element.style.textStrokeColor ?? '#000000'}
              onChange={(event) =>
                updateElementStyle(element.id, { textStrokeColor: event.target.value })
              }
            />
          </div>
          <div className="field">
            <label>层级</label>
            <button className="btn btn-ghost" onClick={() => reorderElement(element.id, 'front')}>
              置顶
            </button>
            <button className="btn btn-ghost" onClick={() => reorderElement(element.id, 'forward')}>
              上移
            </button>
            <button
              className="btn btn-ghost"
              onClick={() => reorderElement(element.id, 'backward')}
            >
              下移
            </button>
            <button className="btn btn-ghost" onClick={() => reorderElement(element.id, 'back')}>
              置底
            </button>
          </div>
          <div className="field">
            <label>对话</label>
            <button className="btn btn-ghost" onClick={() => addElementAttachment(element.id)}>
              添加到对话
            </button>
          </div>

          {element.type === 'Image' && (
            <>
              <div className="field">
                <label>填充</label>
                <select
                  value={element.style.objectFit ?? 'cover'}
                  onChange={(event) =>
                    patchStyle({ objectFit: event.target.value as 'cover' | 'contain' | 'fill' })
                  }
                >
                  <option value="cover">覆盖（裁切填满）</option>
                  <option value="contain">适应（完整显示）</option>
                  <option value="fill">拉伸（变形填满）</option>
                </select>
              </div>
              <div className="field">
                <label>缩放</label>
                <input
                  type="number"
                  min={10}
                  max={500}
                  step={5}
                  value={element.style.imageScale ?? 100}
                  onChange={(event) => {
                    const imageScale = Number(event.target.value)
                    // 输入框被清空时 Number('') 是 0：非法值不写入项目
                    if (!Number.isFinite(imageScale) || imageScale < 10 || imageScale > 500) return
                    patchStyle({ imageScale })
                  }}
                />
                <span style={{ color: 'var(--text-3)' }}>%</span>
                <button
                  className="btn btn-ghost"
                  onClick={() => patchStyle({ imageScale: 100 })}
                  title="恢复 100%"
                >
                  重置
                </button>
              </div>
            </>
          )}
        </>
      )}

      {!element && region && (
        <>
          <div className="field">
            <label>名称</label>
            <span>{region.name}</span>
          </div>
          <div className="field">
            <label>类型</label>
            <select
              value={region.type}
              onChange={(event) => setRegionType(region.id, event.target.value as RegionType)}
            >
              {REGION_TYPES.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>位置</label>
            <input
              type="number"
              title="X"
              value={Math.round(region.x)}
              onChange={(event) =>
                updateRegionGeometry(region.id, { x: Number(event.target.value) })
              }
            />
            <input
              type="number"
              title="Y"
              value={Math.round(region.y)}
              onChange={(event) =>
                updateRegionGeometry(region.id, { y: Number(event.target.value) })
              }
            />
          </div>
          <div className="field">
            <label>尺寸</label>
            <input
              type="number"
              title="宽"
              value={Math.round(region.width)}
              onChange={(event) =>
                updateRegionGeometry(region.id, { width: Number(event.target.value) })
              }
            />
            <input
              type="number"
              title="高"
              value={Math.round(region.height)}
              onChange={(event) =>
                updateRegionGeometry(region.id, { height: Number(event.target.value) })
              }
            />
          </div>
          <div className="field">
            <label>锁定</label>
            <button className="btn btn-ghost" onClick={() => toggleRegionLock(region.id)}>
              {region.locked ? '解锁' : '锁定'}
            </button>
            <button className="btn btn-ghost" onClick={() => addRegionAttachment(region.id)}>
              添加到对话
            </button>
            <button className="btn btn-danger" onClick={deleteSelectedRegion}>
              删除
            </button>
          </div>
        </>
      )}
    </Panel>
  )
}
