import { useEffect, useMemo, useRef, useState } from 'react'
import { hasFieldToken, resolveFieldTemplate, type FieldContext } from '@pressroom/field-templates'
import type { PublicationElement } from '@pressroom/publication-schema'
import { activePageOf, useWorkbench } from '../store/workbench'
import CanvasContextMenu, { type ContextTarget } from './CanvasContextMenu'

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

interface Guides {
  vertical: number[]
  horizontal: number[]
}

const STAGE_PADDING = 40
const SNAP_PIXELS = 6

function elementText(
  element: PublicationElement,
  meta: { issue?: string; date?: string },
  context: FieldContext
): string {
  const templated = hasFieldToken(element.content)
  let base: string
  switch (element.type) {
    case 'PageNumber':
      base = element.content || '1'
      break
    case 'DateField':
      base = templated ? element.content : element.content || meta.date || ''
      break
    case 'IssueNumber':
      base = templated ? element.content : element.content || meta.issue || ''
      break
    default:
      base = element.content
  }
  return templated ? resolveFieldTemplate(base, context) : base
}

export default function CanvasView(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const activePageId = useWorkbench((s) => s.activePageId)
  const selection = useWorkbench((s) => s.selection)
  const selectedRegionId = useWorkbench((s) => s.selectedRegionId)
  const tool = useWorkbench((s) => s.tool)
  const zoom = useWorkbench((s) => s.zoom)
  const regionDraftType = useWorkbench((s) => s.regionDraftType)
  const select = useWorkbench((s) => s.select)
  const setTool = useWorkbench((s) => s.setTool)
  const setZoom = useWorkbench((s) => s.setZoom)
  const createRegion = useWorkbench((s) => s.createRegion)
  const createElementAt = useWorkbench((s) => s.createElementAt)
  const insertImagesFromPaths = useWorkbench((s) => s.insertImagesFromPaths)
  const pasteImageFromClipboard = useWorkbench((s) => s.pasteImageFromClipboard)
  const moveElementTo = useWorkbench((s) => s.moveElementTo)
  const resizeElementTo = useWorkbench((s) => s.resizeElementTo)
  const deleteSelected = useWorkbench((s) => s.deleteSelected)
  const copySelection = useWorkbench((s) => s.copySelection)
  const cutSelection = useWorkbench((s) => s.cutSelection)
  const pasteClipboard = useWorkbench((s) => s.pasteClipboard)
  const addElementAttachment = useWorkbench((s) => s.addElementAttachment)
  const addRegionAttachment = useWorkbench((s) => s.addRegionAttachment)

  const stageRef = useRef<HTMLDivElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const paperRef = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<Box | null>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [override, setOverride] = useState<Record<string, Box>>({})
  const [guides, setGuides] = useState<Guides>({ vertical: [], horizontal: [] })
  const [scroll, setScroll] = useState({ x: 0, y: 0 })
  const [menu, setMenu] = useState<{ x: number; y: number; target: ContextTarget } | null>(null)

  const page = activePageOf(project, activePageId)

  const fieldContext: FieldContext = useMemo(
    () => ({
      date: project?.metadata.date ?? project?.createdAt ?? new Date().toISOString(),
      title: project?.metadata.title || project?.title,
      issue: project?.metadata.issue ?? project?.issue,
      page:
        project && page
          ? Math.max(1, project.pages.findIndex((item) => item.id === page.id) + 1)
          : 1,
      pageCount: project?.pages.length ?? 1,
      version: project?.metadata.version,
      status: project?.metadata.status,
      publisher: project?.metadata.publisher
    }),
    [project, page]
  )
  const canvasWidth = page?.canvas.width ?? 2480
  const canvasHeight = page?.canvas.height ?? 3508

  // 键盘：Delete 删除、Esc 回到选择工具、复制 / 剪切 / 粘贴 / 添加到对话
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      const mod = event.ctrlKey || event.metaKey
      if (mod && event.key.toLowerCase() === 'c') {
        event.preventDefault()
        copySelection()
        return
      }
      if (mod && event.key.toLowerCase() === 'x') {
        event.preventDefault()
        cutSelection()
        return
      }
      if (mod && event.key.toLowerCase() === 'v') {
        // 只有剪贴板里有元素/选区时才拦截 Ctrl+V，避免影响图片粘贴
        if (!useWorkbench.getState().canvasClipboard) return
        event.preventDefault()
        pasteClipboard()
        return
      }
      if (mod && event.shiftKey && event.key.toLowerCase() === 'a') {
        event.preventDefault()
        const state = useWorkbench.getState()
        const selectedId = state.selection[0]
        if (selectedId) addElementAttachment(selectedId)
        else if (state.selectedRegionId) addRegionAttachment(state.selectedRegionId)
        return
      }
      if (event.key === 'Delete' || event.key === 'Backspace') deleteSelected()
      if (event.key === 'Escape') setTool('select')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    deleteSelected,
    setTool,
    copySelection,
    cutSelection,
    pasteClipboard,
    addElementAttachment,
    addRegionAttachment
  ])

  // Ctrl+V 粘贴剪贴板图片（Office 式）
  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const items = [...(event.clipboardData?.items ?? [])]
      if (!items.some((item) => item.type.startsWith('image/'))) return
      event.preventDefault()
      void pasteImageFromClipboard()
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [pasteImageFromClipboard])

  // Ctrl + 滚轮缩放：必须用非 passive 的原生监听，否则 preventDefault 无效
  useEffect(() => {
    const element = wrapRef.current
    if (!element) return
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey) return
      event.preventDefault()
      const current = useWorkbench.getState().zoom
      setZoom(current * (event.deltaY < 0 ? 1.1 : 1 / 1.1))
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [setZoom])

  const toLocal = (clientX: number, clientY: number): { x: number; y: number } => {
    const rect = paperRef.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return { x: (clientX - rect.left) / zoom, y: (clientY - rect.top) / zoom }
  }

  /** 拖动时吸附到区域与其他元素的边缘 */
  const snapBox = (box: Box, excludeId: string): { box: Box; guides: Guides } => {
    if (!page) return { box, guides: { vertical: [], horizontal: [] } }
    const threshold = SNAP_PIXELS / zoom
    const verticalCandidates = new Set<number>()
    const horizontalCandidates = new Set<number>()

    for (const region of page.regions) {
      verticalCandidates.add(region.x).add(region.x + region.width)
      horizontalCandidates.add(region.y).add(region.y + region.height)
    }
    for (const element of page.elements) {
      if (element.id === excludeId) continue
      verticalCandidates.add(element.x).add(element.x + element.width)
      horizontalCandidates.add(element.y).add(element.y + element.height)
    }

    const next = { ...box }
    const guides: Guides = { vertical: [], horizontal: [] }

    const pick = (candidates: Set<number>, value: number): number | null => {
      let best: number | null = null
      for (const candidate of candidates) {
        if (
          Math.abs(candidate - value) <= threshold &&
          (best === null || Math.abs(candidate - value) < Math.abs(best - value))
        ) {
          best = candidate
        }
      }
      return best
    }

    const leftSnap = pick(verticalCandidates, box.x)
    const rightSnap = pick(verticalCandidates, box.x + box.width)
    if (leftSnap !== null) {
      next.x = leftSnap
      guides.vertical.push(leftSnap)
    } else if (rightSnap !== null) {
      next.x = rightSnap - box.width
      guides.vertical.push(rightSnap)
    }

    const topSnap = pick(horizontalCandidates, box.y)
    const bottomSnap = pick(horizontalCandidates, box.y + box.height)
    if (topSnap !== null) {
      next.y = topSnap
      guides.horizontal.push(topSnap)
    } else if (bottomSnap !== null) {
      next.y = bottomSnap - box.height
      guides.horizontal.push(bottomSnap)
    }

    return { box: next, guides }
  }

  const onPaperPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!project || !page) return
    const point = toLocal(event.clientX, event.clientY)

    if (tool === 'text' || tool === 'image') {
      createElementAt(tool === 'text' ? 'Text' : 'Image', {
        x: point.x,
        y: point.y,
        width: tool === 'text' ? 320 : 400,
        height: tool === 'text' ? 48 : 300
      })
      setTool('select')
      return
    }

    if (tool === 'region' || tool === 'rect' || tool === 'line') {
      event.currentTarget.setPointerCapture(event.pointerId)
      setDraft({ x: point.x, y: point.y, width: 0, height: 0 })
      return
    }

    if (event.target === paperRef.current) select([], null)
  }

  const onPaperPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const point = toLocal(event.clientX, event.clientY)

    if (draft) {
      setDraft({
        x: Math.min(draft.x, point.x),
        y: Math.min(draft.y, point.y),
        width: Math.abs(point.x - draft.x),
        height: Math.abs(point.y - draft.y)
      })
      return
    }

    if (drag) {
      const dx = point.x - drag.startX
      const dy = point.y - drag.startY
      const raw: Box =
        drag.kind === 'move'
          ? { ...drag.origin, x: drag.origin.x + dx, y: drag.origin.y + dy }
          : {
              ...drag.origin,
              width: Math.max(8, drag.origin.width + dx),
              height: Math.max(8, drag.origin.height + dy)
            }
      const snapped = snapBox(raw, drag.elementId)
      setOverride((prev) => ({ ...prev, [drag.elementId]: snapped.box }))
      setGuides(snapped.guides)
    }
  }

  const onPaperPointerUp = (): void => {
    if (draft) {
      if (draft.width > 12 && draft.height > 12) {
        if (tool === 'region') createRegion(draft)
        else if (tool === 'rect') createElementAt('Shape', draft)
        else if (tool === 'line') createElementAt('Divider', { ...draft, height: 4 })
      }
      setDraft(null)
      setTool('select')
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
      setGuides({ vertical: [], horizontal: [] })
    }
  }

  const sortedElements = useMemo(
    () => [...(page?.elements ?? [])].sort((a, b) => a.zIndex - b.zIndex),
    [page?.elements]
  )

  const horizontalTicks = useMemo(() => {
    const ticks: { x: number; label?: string }[] = []
    for (let value = 0; value <= canvasWidth; value += 50) {
      ticks.push({ x: value, label: value % 100 === 0 ? String(value) : undefined })
    }
    return ticks
  }, [canvasWidth])

  const verticalTicks = useMemo(() => {
    const ticks: { y: number; label?: string }[] = []
    for (let value = 0; value <= canvasHeight; value += 50) {
      ticks.push({ y: value, label: value % 100 === 0 ? String(value) : undefined })
    }
    return ticks
  }, [canvasHeight])

  const stageWidth = canvasWidth * zoom + STAGE_PADDING * 2
  const stageHeight = canvasHeight * zoom + STAGE_PADDING * 2

  return (
    <div
      className="canvas-wrap"
      ref={wrapRef}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault()
        const paths = [...event.dataTransfer.files]
          .map((file) => window.pressroom.files.pathForFile(file))
          .filter((path) => path.length > 0)
        void insertImagesFromPaths(paths)
      }}
    >
      <div className="ruler-corner" />

      <div className="ruler horizontal">
        <svg
          width={stageWidth}
          height={20}
          style={{ transform: `translateX(${-scroll.x}px)` }}
          aria-hidden="true"
        >
          {horizontalTicks.map((tick) => {
            const px = STAGE_PADDING + tick.x * zoom
            return (
              <g key={tick.x}>
                <line x1={px} y1={tick.label ? 8 : 14} x2={px} y2={20} stroke="currentColor" />
                {tick.label && (
                  <text x={px + 3} y={10} fontSize={9} fill="currentColor">
                    {tick.label}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      </div>

      <div className="ruler vertical">
        <svg
          width={20}
          height={stageHeight}
          style={{ transform: `translateY(${-scroll.y}px)` }}
          aria-hidden="true"
        >
          {verticalTicks.map((tick) => {
            const py = STAGE_PADDING + tick.y * zoom
            return (
              <g key={tick.y}>
                <line x1={tick.label ? 8 : 14} y1={py} x2={20} y2={py} stroke="currentColor" />
                {tick.label && (
                  <text x={2} y={py - 3} fontSize={9} fill="currentColor">
                    {tick.label}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      </div>

      <div
        className="canvas-stage"
        ref={stageRef}
        onScroll={(event) =>
          setScroll({
            x: event.currentTarget.scrollLeft,
            y: event.currentTarget.scrollTop
          })
        }
      >
        {!project && <div className="empty">新建或打开一个项目开始排版。</div>}

        {project && page && (
          <div style={{ width: canvasWidth * zoom, height: canvasHeight * zoom }}>
            <div
              ref={paperRef}
              className="canvas-paper"
              style={{
                width: canvasWidth,
                height: canvasHeight,
                transform: `scale(${zoom})`,
                cursor: tool === 'select' ? 'default' : 'crosshair'
              }}
              onPointerDown={onPaperPointerDown}
              onPointerMove={onPaperPointerMove}
              onPointerUp={onPaperPointerUp}
              onContextMenu={(event) => {
                event.preventDefault()
                setMenu({ x: event.clientX, y: event.clientY, target: { kind: 'canvas' } })
              }}
            >
              {page.background && (
                <img
                  src={page.background.uri}
                  alt=""
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    opacity: page.background.opacity ?? 1,
                    pointerEvents: 'none'
                  }}
                />
              )}
              {page.regions.map((region) => (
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
                    if (tool !== 'select') return
                    event.stopPropagation()
                    select([], region.id)
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    select([], region.id)
                    setMenu({
                      x: event.clientX,
                      y: event.clientY,
                      target: { kind: 'region', id: region.id }
                    })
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
                      fontFamily: element.style.fontFamily,
                      fontSize: element.style.fontSize,
                      fontWeight: element.style.fontWeight,
                      letterSpacing: element.style.letterSpacing,
                      WebkitTextStrokeColor: element.style.textStrokeColor,
                      WebkitTextStrokeWidth: element.style.textStrokeWidth
                        ? `${element.style.textStrokeWidth}px`
                        : undefined,
                      color: element.style.color,
                      backgroundColor: element.style.backgroundColor,
                      border: element.style.borderWidth
                        ? `${element.style.borderWidth}px solid ${element.style.borderColor ?? '#0049AD'}`
                        : undefined,
                      borderRadius: element.style.borderRadius,
                      textAlign: element.style.textAlign,
                      lineHeight: element.style.lineHeight,
                      opacity: element.style.opacity
                    }}
                    onPointerDown={(event) => {
                      if (tool !== 'select') return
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
                    onContextMenu={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      select([element.id], element.regionId)
                      setMenu({
                        x: event.clientX,
                        y: event.clientY,
                        target: { kind: 'element', id: element.id }
                      })
                    }}
                  >
                    {element.type === 'Image' ? (
                      element.content ? (
                        <img
                          src={element.content}
                          alt=""
                          referrerPolicy="no-referrer"
                          style={{
                            width: '100%',
                            height: '100%',
                            objectFit: element.style.objectFit ?? 'cover',
                            transform:
                              element.style.imageScale !== undefined &&
                              Number.isFinite(element.style.imageScale)
                                ? `scale(${Math.min(Math.max(element.style.imageScale, 10), 500) / 100})`
                                : undefined
                          }}
                        />
                      ) : (
                        <span style={{ color: '#7a8aa0', fontSize: 20 }}>图片框</span>
                      )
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
                        {elementText(
                          element,
                          { issue: project.metadata.issue, date: project.metadata.date },
                          fieldContext
                        )}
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

              {guides.vertical.map((x) => (
                <div key={`v-${x}`} className="snap-guide vertical" style={{ left: x }} />
              ))}
              {guides.horizontal.map((y) => (
                <div key={`h-${y}`} className="snap-guide horizontal" style={{ top: y }} />
              ))}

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

      {tool === 'region' && (
        <div
          style={{
            position: 'absolute',
            left: 60,
            bottom: 12,
            padding: '4px 10px',
            background: 'var(--chrome-2)',
            border: '1px solid var(--line-soft)',
            borderRadius: 4,
            color: 'var(--text-2)'
          }}
        >
          在画布上拖拽定义区域（{regionDraftType}）
        </div>
      )}

      {menu && (
        <CanvasContextMenu
          x={menu.x}
          y={menu.y}
          target={menu.target}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  )
}
