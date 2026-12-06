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

const REMOTE_TIMEOUT_MS = 15_000

async function toDataUrl(uri: string): Promise<string> {
  const path = uri.startsWith('file://') ? fileURLToPath(uri) : uri
  const buffer = await readFile(path)
  const ext = path.split('.').pop()?.toLowerCase() ?? 'png'
  return `data:${MIME_BY_EXT[ext] ?? 'image/png'};base64,${buffer.toString('base64')}`
}

/** 远程图片也内联：渲染在 about:blank 源下进行，外链可能因鉴权 / 防盗链 / 网络失败而空白 */
async function toDataUrlFromRemote(uri: string): Promise<string> {
  const response = await fetch(uri, { signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const mime = response.headers.get('content-type')?.split(';')[0]?.trim()
  const buffer = Buffer.from(await response.arrayBuffer())
  return `data:${mime && mime.startsWith('image/') ? mime : 'image/png'};base64,${buffer.toString('base64')}`
}

function isLocal(uri: string): boolean {
  return uri.startsWith('file://') || /^[A-Za-z]:[\\/]/.test(uri) || uri.startsWith('/')
}

function isRemote(uri: string): boolean {
  return uri.startsWith('http://') || uri.startsWith('https://')
}

/**
 * 渲染前把图片（底图与图片框）内联成 data URL。
 * Playwright 的 setContent 运行在 about:blank 源下：直接引用 file:// 会被拦截，
 * 外链图片也可能加载失败，两种情况都会渲染出空白图。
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
          if (element.type !== 'Image' || !element.content) return element
          if (isLocal(element.content)) {
            try {
              return { ...element, content: await toDataUrl(element.content) }
            } catch {
              return element
            }
          }
          if (isRemote(element.content)) {
            try {
              return { ...element, content: await toDataUrlFromRemote(element.content) }
            } catch {
              // 下载失败时保留原地址：至少画布上还能看到，渲染结果里可能空白
              return element
            }
          }
          return element
        })
      )

      return { ...page, background, elements }
    })
  )

  return { ...project, pages }
}
