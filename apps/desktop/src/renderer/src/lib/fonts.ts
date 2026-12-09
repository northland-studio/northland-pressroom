/**
 * 系统字体读取。
 *
 * 优先使用 Chromium 的 Local Font Access API（window.queryLocalFonts），
 * 它能给出真实字体族名（含中文字体）；不可用时回退到主进程扫描字体目录，
 * 再不行就用内置常用字体列表。
 */

export interface SystemFont {
  family: string
  fullName: string
}

interface LocalFontData {
  family: string
  fullName: string
}

interface CustomFont {
  family: string
  url: string
}

interface FontsBridge {
  fonts?: {
    list(): Promise<string[]>
    listCustom(): Promise<CustomFont[]>
  }
}

const FALLBACK_FONTS = [
  'Microsoft YaHei',
  'Microsoft YaHei UI',
  'SimSun',
  'SimHei',
  'KaiTi',
  'FangSong',
  'DengXian',
  'Source Han Sans SC',
  'Source Han Serif SC',
  'Noto Sans CJK SC',
  'PingFang SC',
  'Segoe UI',
  'Arial',
  'Times New Roman'
]

let cache: SystemFont[] | null = null

function uniqueSorted(families: string[]): SystemFont[] {
  const seen = new Set<string>()
  const result: SystemFont[] = []
  for (const family of families) {
    const trimmed = family.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push({ family: trimmed, fullName: trimmed })
  }
  return result.sort((a, b) => a.family.localeCompare(b.family, 'zh-Hans-CN'))
}

export async function listSystemFonts(): Promise<SystemFont[]> {
  if (cache) return cache

  const query = (window as unknown as { queryLocalFonts?: () => Promise<LocalFontData[]> })
    .queryLocalFonts
  if (typeof query === 'function') {
    try {
      const fonts = await query.call(window)
      if (fonts.length > 0) {
        cache = uniqueSorted(fonts.map((font) => font.family))
        return cache
      }
    } catch {
      // 用户拒绝授权或 API 不可用，继续走回退方案
    }
  }

  const bridge = (window as unknown as { pressroom?: FontsBridge }).pressroom
  if (bridge?.fonts?.list) {
    try {
      const families = await bridge.fonts.list()
      if (families.length > 0) {
        cache = uniqueSorted(families)
        return cache
      }
    } catch {
      // 忽略，继续走内置列表
    }
  }

  cache = uniqueSorted(FALLBACK_FONTS)
  return cache
}

export function clearFontCache(): void {
  cache = null
}

/**
 * 加载 userData/fonts 与安装目录里的自定义字体。
 * 用 FontFace + file:// URL 注册，失败时静默跳过（仅在列表里显示名称）。
 */
export async function loadCustomFonts(): Promise<void> {
  const bridge = (window as unknown as { pressroom?: FontsBridge }).pressroom
  if (!bridge?.fonts?.listCustom) return
  try {
    const fonts = await bridge.fonts.listCustom()
    await Promise.all(
      fonts.map(async (font) => {
        if (document.fonts.check(`12px "${font.family}"`)) return
        try {
          const face = new FontFace(font.family, `url("${font.url}")`)
          await face.load()
          document.fonts.add(face)
        } catch {
          // 单个字体加载失败不影响其它字体
        }
      })
    )
    clearFontCache()
  } catch {
    // 桥接不可用时忽略
  }
}
