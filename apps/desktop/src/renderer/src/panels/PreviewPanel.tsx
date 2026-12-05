import { useEffect, useState } from 'react'
import Panel from '../components/Panel'
import { activePageOf, useWorkbench } from '../store/workbench'

export default function PreviewPanel(): JSX.Element {
  const project = useWorkbench((s) => s.project)
  const activePageId = useWorkbench((s) => s.activePageId)
  const [preview, setPreview] = useState<{ html: string; width: number; height: number } | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)

  const page = activePageOf(project, activePageId)

  useEffect(() => {
    if (!project || !page) return
    let cancelled = false
    setError(null)
    void window.pressroom.project
      .previewHtml(project, page.id)
      .then((result) => {
        if (!cancelled) setPreview(result)
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError((cause as Error).message)
      })
    return () => {
      cancelled = true
    }
  }, [project, page])

  return (
    <Panel id="preview" title="渲染预览">
      {error && <div className="empty">{error}</div>}
      {!error && !preview && <div className="empty">正在生成预览…</div>}
      {preview && (
        <iframe
          title="渲染预览"
          srcDoc={preview.html}
          style={{
            width: '100%',
            height: '100%',
            minHeight: 200,
            border: '1px solid var(--line-soft)',
            borderRadius: 4,
            background: '#fff'
          }}
        />
      )}
    </Panel>
  )
}
