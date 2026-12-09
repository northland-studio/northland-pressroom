import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { clipboard, dialog, nativeImage } from 'electron'

export interface ImportedImage {
  uri: string
  width: number
  height: number
  name: string
}

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif']

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml'
}

function mimeOf(filePath: string): string {
  return MIME_BY_EXT[extname(filePath).toLowerCase()] ?? 'image/png'
}

/**
 * 读取本地图片并直接转成 data URL。
 * 1.0.1 起项目文件纯自包含：不再把图片复制进 .assets 目录。
 */
export async function importImageFromPath(
  source: string,
  _projectFilePath?: string | null
): Promise<ImportedImage> {
  const buffer = await readFile(source)
  const size = nativeImage.createFromPath(source).getSize()
  if (size.width === 0 || size.height === 0) {
    throw new Error(`无法读取图片尺寸：${basename(source)}`)
  }

  return {
    uri: `data:${mimeOf(source)};base64,${buffer.toString('base64')}`,
    width: size.width,
    height: size.height,
    name: basename(source)
  }
}

/** 弹出文件选择框，批量导入图片 */
export async function pickAndImportImages(
  projectFilePath: string | null
): Promise<ImportedImage[] | null> {
  if (!projectFilePath) throw new Error('请先保存项目，再插入图片')

  const picked = await dialog.showOpenDialog({
    title: '插入图片',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '图片', extensions: IMAGE_EXTENSIONS }]
  })
  if (picked.canceled || picked.filePaths.length === 0) return null

  const imported: ImportedImage[] = []
  for (const source of picked.filePaths) {
    imported.push(await importImageFromPath(source, projectFilePath))
  }
  return imported
}

/** 把剪贴板里的图片转成 data URL（Ctrl+V 粘贴图片） */
export async function saveClipboardImage(
  projectFilePath: string | null
): Promise<ImportedImage | null> {
  if (!projectFilePath) throw new Error('请先保存项目，再粘贴图片')

  const image = clipboard.readImage()
  if (image.isEmpty()) return null

  const size = image.getSize()
  return {
    uri: `data:image/png;base64,${image.toPNG().toString('base64')}`,
    width: size.width,
    height: size.height,
    name: '粘贴图片.png'
  }
}
