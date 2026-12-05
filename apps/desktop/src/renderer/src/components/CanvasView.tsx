import { useEffect, useMemo, useRef, useState } from 'react'
import type { PublicationElement, RegionType } from '@pressroom/publication-schema'
import { useWorkbench } from '../store/workbench'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

interface DragState {
  kind: 'move' | 'resize'
  elementId: string
  startX: number
  startY: number
  origin: Box
}

const REGION_TYPES: { id: RegionType; label: string }[] = [
  { id: 'agent_workspace', label: 'Agent 工作区' },
  { id: 'static', label: '静态底图' },
  { id: 'program_field', label: '程序字段' },
  { id: 'human_locked', label: '人工锁定' }
]

function elementText(element: PublicationElement, meta: { issue?: string; date?: string }): string {
  switch (element.type) {
    case 'PageNumber':
      return element.content || '1'
    case 'DateField':
      return element.content || meta.date || ''
    case 'IssueNumber':
      return element.content || meta.issue || ''
    default:
      return element.content
  }
}

export default function CanvasView(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const selection = useWorkbench((s) => s.selection)
  const selectedRegionId = useWorkbench((s) => s.selectedRegionId)
  const regionDraftType = useWorkbench((s) => s.regionDraftType)
  const setRegionDraftType = useWorkbench((s) => s.setRegionDraftType)
  const select = useWorkbench((s) => s.select)
  const createRegion = useWorkbench((s) => s.createRegion)
  const moveElementTo = useWorkbench((s) => s.moveElementTo)
  const resizeElementTo = useWorkbench((s) => s.resizeElementTo)
  const addTextElement = useWorkbench((s) => s.addTextElement)
  const deleteSelected = useWorkbench((s) => s.deleteSelected)

  const stageRef = useRef<HTMLDivElement>(null)
  const paperRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.25)
  const [mode, setMode] = useState<'select' | 'region'>('select')
  const [draft, setDraft] = useState<Box | null>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [override, setOverride] = useState<Record<string, Box>>({})

  const canvasWidth = project?.canvas.width ?? 2480
  const canvasHeight = project?.canvas.height ?? 3508

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const update = (): void => {
      const available = stage.clientWidth - 96
      setScale(Math.min(Math.max(available / canvasWidth, 0.08), 1))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [canvasWidth])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Delete' || event.key === 'Backspace') {
        const target = event.target as HTMLElement | null
        if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
        deleteSelected()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [deleteSelected])

  const toLocal = (clientX: number, clientY: number): { x: number; y: number } => {
    const rect = paperRef.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale }
  }

  const onPaperPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (mode !== 'region' || event.target !== paperRef.current) return
    const point = toLocal(event.clientX, event.clientY)
    event.currentTarget.setPointerCapture(event.pointerId)
    setDraft({ x: point.x, y: point.y, width: 0, height: 0 })
  }

  const onPaperPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (draft) {
      const point = toLocal(event.clientX, event.clientY)
      setDraft({
        x: Math.min(draft.x, point.x),
        y: Math.min(draft.y, point.y),
        width: Math.abs(point.x - draft.x),
        height: Math.abs(point.y - draft.y)
      })
      return
    }
    if (drag) {
      const point = toLocal(event.clientX, event.clientY)
      const dx = point.x - drag.startX
      const dy = point.y - drag.startY
      const next: Box =
        drag.kind === 'move'
          ? { ...drag.origin, x: drag.origin.x + dx, y: drag.origin.y + dy }
          : {
              ...drag.origin,
              width: Math.max(8, drag.origin.width + dx),
              height: Math.max(8, drag.origin.height + dy)
            }
      setOverride((prev) => ({ ...prev, [drag.elementId]: next }))
    }
  }

  const onPaperPointerUp = (): void => {
    if (draft) {
      if (draft.width > 20 && draft.height > 20) createRegion(draft)
      setDraft(null)
      setMode('select')
      return
    }
    if (drag) {
      const box = override[drag.elementId]
      if (box) {
        if (drag.kind === 'move') moveElementTo(drag.elementId, box.x, box.y)
        else resizeElementTo(drag.elementId, box.width, box.height)
      }
      setDrag(null)
      setOverride({})
    }
  }

  const sortedElements = useMemo(
    () => [...(project?.elements ?? [])].sort((a, b) => a.zIndex - b.zIndex),
    [project?.elements]
  )

  return (
    <section style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div className="panel-header" style={{ background: 'var(--surface)' }}>
        <span>出版物画布</span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            className={`btn ${mode === 'region' ? 'btn-primary' : 'btn-ghost'}`}
            disabled={!project}
            onClick={() => setMode(mode === 'region' ? 'select' : 'region')}
          >
            {mode === 'region' ? '取消定义' : '定义区域'}
          </button>
          <select
            value={regionDraftType}
            onChange={(event) => setRegionDraftType(event.target.value as RegionType)}
            disabled={!project}
            style={{ padding: '4px 6px', borderRadius: 6, border: '1px solid var(--line)' }}
          >
            {REGION_TYPES.map((type) => (
              <option key={type.id} value={type.id}>
                {type.label}
              </option>
            ))}
          </select>
          <button className="btn btn-ghost" disabled={!project} onClick={addTextElement}>
            添加文字
          </button>
          <span className="badge">{Math.round(scale * 100)}%</span>
        </div>
      </div>

      <div className="canvas-stage" ref={stageRef}>
        {!project && <div className="empty">新建或打开一个项目开始排版。</div>}
        {project && (
          <div style={{ width: canvasWidth * scale, height: canvasHeight * scale }}>
            <div
              ref={paperRef}
              className="canvas-paper"
              style={{
                width: canvasWidth,
                height: canvasHeight,
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
                backgroundImage: project.background ? `url(${project.background.uri})` : undefined,
                backgroundSize: 'cover'
              }}
              onPointerDown={onPaperPointerDown}
              onPointerMove={onPaperPointerMove}
              onPointerUp={onPaperPointerUp}
            >
              {project.regions.map((region) => (
                <div
                  key={region.id}
                  className={`canvas-region ${selectedRegionId === region.id ? 'selected' : ''}`}
                  data-type={region.type}
                  style={{
                    left: region.x,
                    top: region.y,
                    width: region.width,
                    height: region.height
                  }}
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    select([], region.id)
                  }}
                >
                  <span className="label">
                    {region.name}
                    {region.locked ? ' · 已锁定' : ''}
                  </span>
                </div>
              ))}

              {sortedElements.map((element) => {
                if (!element.visible) return null
                const box = override[element.id] ?? element
                const selected = selection.includes(element.id)
                return (
                  <div
                    key={element.id}
                    className={`canvas-element ${selected ? 'selected' : ''} ${
                      element.locked ? 'locked' : ''
                    }`}
                    style={{
                      left: box.x,
                      top: box.y,
                      width: box.width,
                      height: box.height,
                      transform: element.rotation ? `rotate(${element.rotation}deg)` : undefined,
                      fontSize: element.style.fontSize,
                      fontWeight: element.style.fontWeight,
                      color: element.style.color,
                      backgroundColor:
                        element.type === 'Shape' ? element.style.backgroundColor : undefined,
                      textAlign: element.style.textAlign,
                      lineHeight: element.style.lineHeight,
                      opacity: element.style.opacity
                    }}
                    onPointerDown={(event) => {
                      event.stopPropagation()
                      select([element.id], element.regionId)
                      if (element.locked) return
                      const point = toLocal(event.clientX, event.clientY)
                      setDrag({
                        kind: 'move',
                        elementId: element.id,
                        startX: point.x,
                        startY: point.y,
                        origin: {
                          x: element.x,
                          y: element.y,
                          width: element.width,
                          height: element.height
                        }
                      })
                    }}
                  >
                    {element.type === 'Image' ? (
                      <img
                        src={element.content}
                        alt=""
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : element.type === 'Divider' ? (
                      <div
                        style={{
                          width: '100%',
                          height: Math.max(1, element.style.borderWidth ?? 2),
                          background: element.style.borderColor ?? '#0A1B33'
                        }}
                      />
                    ) : (
                      <span>
                        {elementText(element, {
                          issue: project.metadata.issue,
                          date: project.metadata.date
                        })}
                      </span>
                    )}
                    {selected && !element.locked && (
                      <span
                        className="handle"
                        onPointerDown={(event) => {
                          event.stopPropagation()
                          const point = toLocal(event.clientX, event.clientY)
                          setDrag({
                            kind: 'resize',
                            elementId: element.id,
                            startX: point.x,
                            startY: point.y,
                            origin: {
                              x: element.x,
                              y: element.y,
                              width: element.width,
                              height: element.height
                            }
                          })
                        }}
                      />
                    )}
                  </div>
                )
              })}

              {draft && (
                <div
                  className="draft-region"
                  style={{
                    left: draft.x,
                    top: draft.y,
                    width: draft.width,
                    height: draft.height
                  }}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
