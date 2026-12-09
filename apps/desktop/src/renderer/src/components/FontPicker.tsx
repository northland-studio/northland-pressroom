import { useEffect, useMemo, useState } from 'react'
import { clearFontCache, listSystemFonts, loadCustomFonts, type SystemFont } from '../lib/fonts'
import { useWorkbench } from '../store/workbench'

interface FontPickerProps {
  value: string | undefined
  onChange: (family: string) => void
}

/** 可搜索的系统字体下拉 */
export default function FontPicker({ value, onChange }: FontPickerProps): JSX.Element {
  const [fonts, setFonts] = useState<SystemFont[]>([])
  const [open, setOpen] = useState(false)
  const [keyword, setKeyword] = useState('')
  const showToast = useWorkbench((s) => s.showToast)

  useEffect(() => {
    if (!open || fonts.length > 0) return
    let cancelled = false
    void listSystemFonts().then((list) => {
      if (!cancelled) setFonts(list)
    })
    return () => {
      cancelled = true
    }
  }, [open, fonts.length])

  const reloadFonts = async (): Promise<void> => {
    clearFontCache()
    await loadCustomFonts()
    setFonts([])
    const list = await listSystemFonts()
    setFonts(list)
  }

  const filtered = useMemo(() => {
    const query = keyword.trim().toLowerCase()
    if (!query) return fonts
    return fonts.filter((font) => font.family.toLowerCase().includes(query))
  }, [fonts, keyword])

  return (
    <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
      <button
        className="ctrl-select"
        style={{ width: '100%', textAlign: 'left' }}
        onClick={() => setOpen((prev) => !prev)}
        title="选择字体"
      >
        {value ?? '默认字体'}
      </button>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            maxHeight: 260,
            overflow: 'auto',
            background: 'var(--chrome-2)',
            border: '1px solid var(--line-soft)',
            borderRadius: 6,
            boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
            zIndex: 40,
            padding: 4
          }}
        >
          <input
            autoFocus
            placeholder="搜索字体"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            style={{
              width: '100%',
              padding: '4px 6px',
              marginBottom: 4,
              background: 'var(--chrome-0)',
              border: '1px solid var(--line-soft)',
              borderRadius: 4
            }}
          />
          {filtered.length === 0 && <div className="empty">没有匹配的字体</div>}
          {filtered.map((font) => (
            <button
              key={font.family}
              className={`list-row ${value === font.family ? 'selected' : ''}`}
              style={{ width: '100%', fontFamily: font.family }}
              onClick={() => {
                onChange(font.family)
                setOpen(false)
                setKeyword('')
              }}
            >
              {font.family}
            </button>
          ))}
          <div className="menu-sep" />
          <div style={{ display: 'flex', gap: 4, padding: 2 }}>
            <button
              className="btn btn-ghost"
              style={{ flex: 1 }}
              onClick={() => {
                void window.pressroom.fonts.import().then(async (result) => {
                  if (result.imported > 0) {
                    showToast(`已导入 ${result.imported} 个字体`)
                    await reloadFonts()
                  } else if (result.failed.length > 0) {
                    showToast(`字体导入失败：${result.failed.join('、')}`)
                  }
                })
              }}
            >
              导入字体…
            </button>
            <button
              className="btn btn-ghost"
              style={{ flex: 1 }}
              onClick={() => void window.pressroom.fonts.openDir()}
            >
              打开目录
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
