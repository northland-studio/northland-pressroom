import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { clipboard, dialog, nativeImage } from 'electron'

export interface ImportedImage {
  uri: string
  width: number
  height: number
  name: string
}

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif']

/** 把一张本地图片复制进项目的 .assets 目录，返回可用的 file:// 地址与尺寸 */
export async function importImageFromPath(
  source: string,
  projectFilePath: string
): Promise<ImportedImage> {
  const assetsDir = join(
    dirname(projectFilePath),
    `${basename(projectFilePath, extname(projectFilePath))}.assets`
  )
  await mkdir(assetsDir, { recursive: true })

  const safeName = basename(source).replace(/[^\w.\-一-龥]+/g, '_')
  const target = join(assetsDir, `${Date.now()}-${safeName}`)
  await copyFile(source, target)

  const size = nativeImage.createFromPath(target).getSize()
  if (size.width === 0 || size.height === 0) {
    throw new Error(`无法读取图片尺寸：${basename(source)}`)
  }

  return {
    uri: pathToFileURL(target).href,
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

/** 把剪贴板里的图片存进项目资源目录（Ctrl+V 粘贴图片） */
export async function saveClipboardImage(
  projectFilePath: string | null
): Promise<ImportedImage | null> {
  if (!projectFilePath) throw new Error('请先保存项目，再粘贴图片')

  const image = clipboard.readImage()
  if (image.isEmpty()) return null

  const assetsDir = join(
    dirname(projectFilePath),
    `${basename(projectFilePath, extname(projectFilePath))}.assets`
  )
  await mkdir(assetsDir, { recursive: true })

  const target = join(assetsDir, `${Date.now()}-pasted.png`)
  await writeFile(target, image.toPNG())

  const size = image.getSize()
  return {
    uri: pathToFileURL(target).href,
    width: size.width,
    height: size.height,
    name: '粘贴图片.png'
  }
}
