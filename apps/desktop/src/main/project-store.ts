import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import {
  parseProject,
  serializeProject,
  type PublicationProject
} from '@pressroom/publication-schema'

export interface LoadResult {
  project: PublicationProject
  filePath: string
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
  if (uri.startsWith('file://')) return uri
  if (isAbsolute(uri)) return pathToFileURL(uri).href
  return pathToFileURL(join(baseDir, uri)).href
}

function toRelative(uri: string, baseDir: string): string {
  if (!uri.startsWith('file://')) return uri
  const absolute = fileURLToPath(uri)
  const rel = relative(baseDir, absolute)
  // 跨盘符或跳出项目目录时保留绝对路径
  if (rel.startsWith('..') || isAbsolute(rel)) return uri
  return rel.split(sep).join('/')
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

/** 保存前把项目内的本地绝对路径还原成相对路径 */
export function relativizeProjectPaths(
  project: PublicationProject,
  filePath: string
): PublicationProject {
  const baseDir = dirname(filePath)
  return {
    ...project,
    pages: project.pages.map((page) => ({
      ...page,
      background: page.background
        ? { ...page.background, uri: toRelative(page.background.uri, baseDir) }
        : undefined,
      elements: page.elements.map((element) =>
        element.type === 'Image'
          ? { ...element, content: toRelative(element.content, baseDir) }
          : element
      )
    })),
    assets: project.assets.map((asset) => ({ ...asset, uri: toRelative(asset.uri, baseDir) }))
  }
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

  await writeFile(tmp, serializeProject(relativizeProjectPaths(project, filePath)), 'utf8')
  try {
    await rename(filePath, bak)
  } catch {
    // 首次保存时目标文件不存在，忽略
  }
  await rename(tmp, filePath)
}
