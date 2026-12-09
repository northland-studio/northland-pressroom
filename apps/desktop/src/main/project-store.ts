import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import {
  parseProject,
  serializeProject,
  type PublicationProject
} from '@pressroom/publication-schema'
import { createLogger } from './logger'

const log = createLogger('project-store')

export interface LoadResult {
  project: PublicationProject
  filePath: string
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp'
}

/** 读取 .xpress 项目文件 */
export async function loadProjectFile(filePath: string): Promise<LoadResult> {
  const text = await readFile(filePath, 'utf8')
  const parsed = parseProject(text)
  if (!parsed.ok) throw new Error(`项目文件无法解析：${parsed.error}`)
  return { project: resolveProjectPaths(parsed.value, filePath), filePath }
}

function isLocalUri(uri: string): boolean {
  return uri.startsWith('file://') || isAbsolute(uri)
}

function toFileUrl(uri: string, baseDir: string): string {
  if (!uri) return uri
  // data / http / asset / blob 已经是可用 URL，不能再拼成本地路径
  if (/^(data:|https?:|asset:|blob:)/i.test(uri)) return uri
  if (uri.startsWith('file://')) return uri
  if (isAbsolute(uri)) return pathToFileURL(uri).href
  return pathToFileURL(join(baseDir, uri)).href
}

/**
 * 载入后把项目内的相对资源路径解析成绝对 file:// URL，供渲染进程直接使用。
 * .xpress 里始终存相对路径，保证项目整体可移动。
 */
export function resolveProjectPaths(
  project: PublicationProject,
  filePath: string
): PublicationProject {
  const baseDir = dirname(filePath)
  return {
    ...project,
    pages: project.pages.map((page) => ({
      ...page,
      background: page.background
        ? { ...page.background, uri: toFileUrl(page.background.uri, baseDir) }
        : undefined,
      elements: page.elements.map((element) =>
        element.type === 'Image' && element.content && !element.content.startsWith('data:')
          ? { ...element, content: toFileUrl(element.content, baseDir) }
          : element
      )
    })),
    assets: project.assets.map((asset) =>
      isLocalUri(asset.uri) || !asset.uri.includes('://')
        ? { ...asset, uri: toFileUrl(asset.uri, baseDir) }
        : asset
    )
  }
}

/** data: URI 原样返回；file:// / 绝对路径 / 相对路径统一读取成 Base64 */
async function toDataUrl(
  uri: string,
  baseDir: string,
  cache: Map<string, string>
): Promise<string> {
  if (!uri || uri.startsWith('data:')) return uri
  // 远程图片保持原地址：保存时不做网络拉取，渲染前由 asset-inline 统一内联
  if (/^(https?:|asset:|blob:)/i.test(uri)) return uri
  const absolute = uri.startsWith('file://')
    ? fileURLToPath(uri)
    : isAbsolute(uri)
      ? uri
      : join(baseDir, uri)
  const cached = cache.get(absolute)
  if (cached) return cached

  try {
    const buffer = await readFile(absolute)
    const mime = MIME_BY_EXT[extname(absolute).toLowerCase()] ?? 'application/octet-stream'
    const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`
    cache.set(absolute, dataUrl)
    return dataUrl
  } catch (error) {
    // 源文件已被移动 / 删除时保留原 URI，不阻断保存
    log.warn('图片内联失败，保留原始路径', { uri: absolute, error })
    return uri
  }
}

/**
 * 保存前把所有本地图片引用转成 Base64，让 .xpress 成为纯自包含单文件。
 * 旧项目里的相对路径 / file:// 仍然兼容。
 */
export async function inlineProjectImages(
  project: PublicationProject,
  baseDir: string
): Promise<PublicationProject> {
  const cache = new Map<string, string>()

  const pages = await Promise.all(
    project.pages.map(async (page) => ({
      ...page,
      background: page.background
        ? { ...page.background, uri: await toDataUrl(page.background.uri, baseDir, cache) }
        : undefined,
      elements: await Promise.all(
        page.elements.map(async (element) =>
          element.type === 'Image' && element.content
            ? { ...element, content: await toDataUrl(element.content, baseDir, cache) }
            : element
        )
      )
    }))
  )

  const assets = await Promise.all(
    project.assets.map(async (asset) => ({
      ...asset,
      uri: await toDataUrl(asset.uri, baseDir, cache)
    }))
  )

  return { ...project, pages, assets }
}

/**
 * 原子保存：先写临时文件再 rename，避免崩溃导致项目损坏。
 * 同时保留一份 .bak，便于人工恢复。
 */
export async function saveProjectFile(
  project: PublicationProject,
  filePath: string
): Promise<void> {
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true })

  const tmp = join(dir, `.${randomUUID()}.tmp`)
  const bak = `${filePath}.bak`

  const inlined = await inlineProjectImages(project, dir)
  await writeFile(tmp, serializeProject(inlined), 'utf8')
  try {
    await rename(filePath, bak)
  } catch {
    // 首次保存时目标文件不存在，忽略
  }
  await rename(tmp, filePath)
}
