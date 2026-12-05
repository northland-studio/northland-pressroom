import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { PublicationProject } from '@pressroom/publication-schema'

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif'
}

async function toDataUrl(uri: string): Promise<string> {
  const path = uri.startsWith('file://') ? fileURLToPath(uri) : uri
  const buffer = await readFile(path)
  const ext = path.split('.').pop()?.toLowerCase() ?? 'png'
  return `data:${MIME_BY_EXT[ext] ?? 'image/png'};base64,${buffer.toString('base64')}`
}

function isLocal(uri: string): boolean {
  return uri.startsWith('file://') || /^[A-Za-z]:[\\/]/.test(uri) || uri.startsWith('/')
}

/**
 * 渲染前把本地图片（底图与图片框）内联成 data URL。
 * Playwright 的 setContent 运行在 about:blank 源下，直接引用 file:// 会被拦截。
 */
export async function inlineLocalImages(project: PublicationProject): Promise<PublicationProject> {
  const pages = await Promise.all(
    project.pages.map(async (page) => {
      const background =
        page.background && isLocal(page.background.uri)
          ? { ...page.background, uri: await toDataUrl(page.background.uri) }
          : page.background

      const elements = await Promise.all(
        page.elements.map(async (element) => {
          if (element.type !== 'Image' || !element.content || !isLocal(element.content)) {
            return element
          }
          try {
            return { ...element, content: await toDataUrl(element.content) }
          } catch {
            return element
          }
        })
      )

      return { ...page, background, elements }
    })
  )

  return { ...project, pages }
}
