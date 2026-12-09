import { useEffect } from 'react'
import { activePageOf, useWorkbench } from '../store/workbench'

export type ContextTarget =
  { kind: 'element'; id: string } | { kind: 'region'; id: string } | { kind: 'canvas' }

interface CanvasContextMenuProps {
  x: number
  y: number
  target: ContextTarget
  onClose: () => void
}

/** 画布右键菜单：元素 / 选区 / 空白三种上下文 */
export default function CanvasContextMenu({
  x,
  y,
  target,
  onClose
}: CanvasContextMenuProps): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const activePageId = useWorkbench((s) => s.activePageId)
  const select = useWorkbench((s) => s.select)
  const copySelection = useWorkbench((s) => s.copySelection)
  const cutSelection = useWorkbench((s) => s.cutSelection)
  const pasteClipboard = useWorkbench((s) => s.pasteClipboard)
  const deleteSelected = useWorkbench((s) => s.deleteSelected)
  const deleteSelectedRegion = useWorkbench((s) => s.deleteSelectedRegion)
  const toggleRegionLock = useWorkbench((s) => s.toggleRegionLock)
  const reorderElement = useWorkbench((s) => s.reorderElement)
  const addElementAttachment = useWorkbench((s) => s.addElementAttachment)
  const addRegionAttachment = useWorkbench((s) => s.addRegionAttachment)
  const hasClipboard = useWorkbench((s) => s.canvasClipboard !== null)

  const page = activePageOf(project, activePageId)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const run = (action: () => void): void => {
    action()
    onClose()
  }

  return (
    <>
      <div
        style={{ position: 'fixed', inset: 0, zIndex: 90 }}
        onPointerDown={onClose}
        onContextMenu={(event) => {
          event.preventDefault()
          onClose()
        }}
      />
      <div
        className="menu-popup"
        style={{ position: 'fixed', left: x, top: y, zIndex: 91, minWidth: 190 }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {target.kind === 'element' && (
          <>
            <button className="menu-item" onClick={() => run(copySelection)}>
              复制 <kbd>Ctrl+C</kbd>
            </button>
            <button className="menu-item" onClick={() => run(cutSelection)}>
              剪切 <kbd>Ctrl+X</kbd>
            </button>
            <button
              className="menu-item"
              disabled={!hasClipboard}
              onClick={() => run(pasteClipboard)}
            >
              粘贴 <kbd>Ctrl+V</kbd>
            </button>
            <div className="menu-sep" />
            <button
              className="menu-item"
              onClick={() => run(() => reorderElement(target.id, 'front'))}
            >
              置于顶层
            </button>
            <button
              className="menu-item"
              onClick={() => run(() => reorderElement(target.id, 'forward'))}
            >
              上移一层
            </button>
            <button
              className="menu-item"
              onClick={() => run(() => reorderElement(target.id, 'backward'))}
            >
              下移一层
            </button>
            <button
              className="menu-item"
              onClick={() => run(() => reorderElement(target.id, 'back'))}
            >
              置于底层
            </button>
            <div className="menu-sep" />
            <button
              className="menu-item"
              onClick={() => run(() => addElementAttachment(target.id))}
            >
              添加到对话
            </button>
            <button className="menu-item" onClick={() => run(deleteSelected)}>
              删除 <kbd>Delete</kbd>
            </button>
          </>
        )}

        {target.kind === 'region' && (
          <>
            <button className="menu-item" onClick={() => run(copySelection)}>
              复制选区
            </button>
            <button
              className="menu-item"
              disabled={!hasClipboard}
              onClick={() => run(pasteClipboard)}
            >
              粘贴
            </button>
            <div className="menu-sep" />
            <button className="menu-item" onClick={() => run(() => addRegionAttachment(target.id))}>
              添加到对话
            </button>
            <button className="menu-item" onClick={() => run(() => toggleRegionLock(target.id))}>
              锁定 / 解锁
            </button>
            <button className="menu-item" onClick={() => run(deleteSelectedRegion)}>
              删除选区
            </button>
          </>
        )}

        {target.kind === 'canvas' && (
          <>
            <button
              className="menu-item"
              disabled={!hasClipboard}
              onClick={() => run(pasteClipboard)}
            >
              粘贴
            </button>
            <button
              className="menu-item"
              onClick={() =>
                run(() =>
                  select(
                    (page?.elements ?? []).filter((item) => item.visible).map((item) => item.id)
                  )
                )
              }
            >
              全选本页元素
            </button>
            <div className="menu-sep" />
            <button className="menu-item" onClick={() => run(() => select([], null))}>
              取消选择
            </button>
          </>
        )}
      </div>
    </>
  )
}
