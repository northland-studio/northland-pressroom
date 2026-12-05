import { useEffect, useRef, useState } from 'react'
import type { DockId } from '../lib/workspace'
import { useWorkbench } from '../store/workbench'

interface SplitterProps {
  dock: DockId
  orientation: 'vertical' | 'horizontal'
}

/** 拖拽分隔条：实时调整左/右/底部停靠区尺寸 */
export default function Splitter({ dock, orientation }: SplitterProps): JSX.Element {
  const setDockSize = useWorkbench((s) => s.setDockSize)
  const size = useWorkbench((s) => s.layout.sizes[dock])
  const [dragging, setDragging] = useState(false)
  const startRef = useRef({ pointer: 0, size: 0 })

  useEffect(() => {
    if (!dragging) return

    const onMove = (event: PointerEvent): void => {
      const delta =
        orientation === 'vertical'
          ? dock === 'left'
            ? event.clientX - startRef.current.pointer
            : startRef.current.pointer - event.clientX
          : startRef.current.pointer - event.clientY
      setDockSize(dock, startRef.current.size + delta)
    }
    const onUp = (): void => setDragging(false)

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [dragging, dock, orientation, setDockSize])

  return (
    <div
      className={`splitter ${orientation} ${dragging ? 'dragging' : ''}`}
      onPointerDown={(event) => {
        startRef.current = {
          pointer: orientation === 'vertical' ? event.clientX : event.clientY,
          size
        }
        setDragging(true)
      }}
    />
  )
}
