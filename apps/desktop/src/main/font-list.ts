import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const FONT_EXTENSIONS = new Set(['ttf', 'otf', 'ttc', 'otc', 'woff', 'woff2'])

function fontDirectories(): string[] {
  if (process.platform === 'win32') {
    const localAppData = process.env['LOCALAPPDATA'] ?? join(homedir(), 'AppData', 'Local')
    return [
      join(process.env['WINDIR'] ?? 'C:\\Windows', 'Fonts'),
      join(localAppData, 'Microsoft', 'Windows', 'Fonts')
    ]
  }
  if (process.platform === 'darwin') {
    return ['/System/Library/Fonts', '/Library/Fonts', join(homedir(), 'Library', 'Fonts')]
  }
  return [
    '/usr/share/fonts',
    '/usr/local/share/fonts',
    join(homedir(), '.fonts'),
    join(homedir(), '.local', 'share', 'fonts')
  ]
}

/** 从字体文件名推断字体族名（够用即可，精确族名以 queryLocalFonts 为准） */
function familyFromFileName(fileName: string): string {
  return fileName
    .replace(/\.(ttf|otf|ttc|otc|woff2?)$/i, '')
    .replace(/[-_](regular|bold|italic|light|medium|black|thin|semibold|demibold)$/i, '')
    .replace(/[-_]/g, ' ')
    .trim()
}

/** 扫描系统字体目录，作为 queryLocalFonts 不可用时的回退方案 */
export async function scanSystemFonts(): Promise<string[]> {
  const families = new Set<string>()
  for (const directory of fontDirectories()) {
    try {
      const entries = await readdir(directory, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isFile()) continue
        const extension = entry.name.split('.').pop()?.toLowerCase() ?? ''
        if (!FONT_EXTENSIONS.has(extension)) continue
        const family = familyFromFileName(entry.name)
        if (family) families.add(family)
      }
    } catch {
      // 目录不存在或无权限时跳过
    }
  }
  return [...families].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
}
