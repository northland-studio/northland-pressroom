import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app } from 'electron'
import type { CustomFontFile, SkillImportResult } from '../shared/ipc'

const FONT_EXTENSIONS = new Set(['ttf', 'otf', 'ttc', 'otc', 'woff', 'woff2'])

/** userData/fonts：用户导入字体（可写） */
export function fontsDir(): string {
  return join(app.getPath('userData'), 'fonts')
}

/** 安装目录随包携带的只读补充字体 */
export function bundledFontsDir(): string | null {
  const candidate = app.isPackaged
    ? join(process.resourcesPath, 'fonts')
    : join(app.getAppPath(), 'resources', 'fonts')
  return existsSync(candidate) ? candidate : null
}

function fontDirectories(): string[] {
  const custom = [fontsDir(), bundledFontsDir()].filter((dir): dir is string => dir !== null)
  if (process.platform === 'win32') {
    const localAppData = process.env['LOCALAPPDATA'] ?? join(homedir(), 'AppData', 'Local')
    return [
      ...custom,
      join(process.env['WINDIR'] ?? 'C:\\Windows', 'Fonts'),
      join(localAppData, 'Microsoft', 'Windows', 'Fonts')
    ]
  }
  if (process.platform === 'darwin') {
    return [
      ...custom,
      '/System/Library/Fonts',
      '/Library/Fonts',
      join(homedir(), 'Library', 'Fonts')
    ]
  }
  return [
    ...custom,
    '/usr/share/fonts',
    '/usr/local/share/fonts',
    join(homedir(), '.fonts'),
    join(homedir(), '.local', 'share', 'fonts')
  ]
}

/**
 * 常见中文字体文件名 → 真实族名。
 *
 * Windows 的字体文件名是拼音 / 英文缩写（simsun.ttc、simfang.ttf），
 * 直接当族名用会导致「宋体 / 仿宋」识别不到，这里做一次映射。
 */
const CJK_ALIASES: { test: RegExp; names: string[] }[] = [
  { test: /^msyhbd/i, names: ['微软雅黑 Bold', 'Microsoft YaHei Bold'] },
  { test: /^msyhl/i, names: ['微软雅黑 Light', 'Microsoft YaHei Light'] },
  { test: /^(msyh|microsoftyahei)/i, names: ['微软雅黑', 'Microsoft YaHei'] },
  { test: /^simsunb/i, names: ['宋体-粗体'] },
  { test: /^(simsun|songti)/i, names: ['宋体', 'SimSun'] },
  { test: /^(simfang|fangsong)/i, names: ['仿宋', 'FangSong'] },
  { test: /^simhei/i, names: ['黑体', 'SimHei'] },
  { test: /^(simkai|kaiti)/i, names: ['楷体', 'KaiTi'] },
  { test: /^dengxian/i, names: ['等线', 'DengXian'] },
  { test: /^stfangsong/i, names: ['华文仿宋', 'STFangsong'] },
  { test: /^stkaiti/i, names: ['华文楷体', 'STKaiti'] },
  { test: /^stsong/i, names: ['华文宋体', 'STSong'] },
  { test: /^stxihei/i, names: ['华文细黑', 'STXihei'] },
  { test: /^(stheiti|sthei)/i, names: ['华文黑体', 'STHeiti'] },
  { test: /^stzhongs/i, names: ['华文中宋', 'STZhongsong'] },
  { test: /^fzshuti/i, names: ['方正舒体', 'FZShuTi'] },
  { test: /^fzyaoti/i, names: ['方正姚体', 'FZYaoTi'] }
]

function prettifyFamily(fileName: string): string {
  return fileName
    .replace(/\.(ttf|otf|ttc|otc|woff2?)$/i, '')
    .replace(/[-_](regular|bold|italic|light|medium|black|thin|semibold|demibold)$/i, '')
    .replace(/[-_]/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (char) => char.toUpperCase())
}

/** 从字体文件名推断族名；中文映射优先，同时保留英文/拼音别名 */
export function fontFamilyNames(fileName: string): string[] {
  const stem = fileName.replace(/\.(ttf|otf|ttc|otc|woff2?)$/i, '')
  for (const alias of CJK_ALIASES) {
    if (alias.test.test(stem)) return alias.names
  }
  const pretty = prettifyFamily(fileName)
  return pretty ? [pretty] : []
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
        for (const family of fontFamilyNames(entry.name)) {
          if (family) families.add(family)
        }
      }
    } catch {
      // 目录不存在或无权限时跳过
    }
  }
  return [...families].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
}

/** 列出 userData/fonts 与安装目录里可被 FontFace 动态加载的字体 */
export async function listCustomFonts(): Promise<CustomFontFile[]> {
  const result: CustomFontFile[] = []
  const seen = new Set<string>()
  for (const directory of [fontsDir(), bundledFontsDir()]) {
    if (!directory || !existsSync(directory)) continue
    let entries: string[]
    try {
      entries = await readdir(directory)
    } catch {
      continue
    }
    for (const entry of entries) {
      const extension = entry.split('.').pop()?.toLowerCase() ?? ''
      if (!FONT_EXTENSIONS.has(extension)) continue
      const family = fontFamilyNames(entry)[0]
      if (!family) continue
      const key = family.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      result.push({ family, url: pathToFileURL(join(directory, entry)).href })
    }
  }
  return result
}

/** 导入字体文件到 userData/fonts */
export async function importFontFiles(paths: string[]): Promise<SkillImportResult> {
  await mkdir(fontsDir(), { recursive: true })
  const failed: string[] = []
  let imported = 0
  for (const source of paths) {
    const extension = source.split('.').pop()?.toLowerCase() ?? ''
    if (!FONT_EXTENSIONS.has(extension)) {
      failed.push(basename(source))
      continue
    }
    try {
      await copyFile(source, join(fontsDir(), basename(source)))
      imported += 1
    } catch {
      failed.push(basename(source))
    }
  }
  return { imported, failed }
}
