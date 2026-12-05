/**
 * 真实渲染：结构化项目 → HTML → Playwright(chromium) → PNG / PDF。
 *
 * playwright 走动态导入，且用变量说明符加载，这样包在没有安装 playwright 时
 * 依然可以 typecheck 与单元测试；只有真正渲染时才需要它。
 */
import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { PublicationProject } from '@pressroom/publication-schema'
import { buildMultiPageDocument, buildRenderedDocument } from './document'
import type { RenderFormat, RenderRequest, RenderResult } from './types'

interface PlaywrightPage {
  setViewportSize(size: { width: number; height: number }): void
  setContent(html: string, options?: { waitUntil?: 'load' }): Promise<void>
  screenshot(options: { path: string; fullPage?: boolean }): Promise<unknown>
  pdf(options: {
    path: string
    width?: string
    height?: string
    printBackground?: boolean
  }): Promise<unknown>
}

interface PlaywrightBrowser {
  newPage(options?: { deviceScaleFactor?: number }): Promise<PlaywrightPage>
  close(): Promise<void>
}

interface PlaywrightModule {
  chromium: {
    launch(options?: { headless?: boolean }): Promise<PlaywrightBrowser>
  }
}

const PLAYWRIGHT_SPECIFIER = 'playwright'

let playwrightSpecifier: string = PLAYWRIGHT_SPECIFIER

/**
 * 指定 playwright 模块位置（file:// URL 或说明符）。
 *
 * 打包后 node_modules 不在 asar 里，主进程在启动时注入随安装包携带的绝对路径。
 */
export function setPlaywrightModulePath(specifier: string): void {
  playwrightSpecifier = specifier
}

async function loadPlaywright(): Promise<PlaywrightModule> {
  let raw: unknown
  try {
    raw = await import(playwrightSpecifier)
  } catch (cause) {
    throw new Error(
      '无法加载 playwright，真实渲染前请先安装：' +
        'pnpm --filter @pressroom/render-engine add -D playwright && pnpm exec playwright install chromium',
      { cause }
    )
  }
  // CJS 包经动态 import 会包一层 default
  const mod = raw as { chromium?: PlaywrightModule['chromium']; default?: PlaywrightModule }
  const resolved = mod.chromium ? (mod as PlaywrightModule) : mod.default
  if (!resolved?.chromium) {
    throw new Error('playwright 模块中没有 chromium，无法渲染')
  }
  return resolved
}

function resolveFileName(fileName: string | undefined, format: RenderFormat): string {
  const fallback = `render.${format}`
  const trimmed = fileName?.trim()
  if (!trimmed) return fallback
  return trimmed.toLowerCase().endsWith(`.${format}`) ? trimmed : `${trimmed}.${format}`
}

/**
 * 真实渲染。
 *
 * - `pdf`：所有页拼成一份多页 PDF。
 * - `png`：只渲染第一页；需要每页一个文件时用 `renderAllPagesPng`。
 */
export async function renderProject(request: RenderRequest): Promise<RenderResult> {
  const { format, outDir } = request
  const scale = request.scale ?? 1
  const document =
    format === 'pdf'
      ? buildMultiPageDocument(request.project)
      : buildRenderedDocument(request.project)
  const { width, height } = document

  await mkdir(outDir, { recursive: true })
  const filePath = join(outDir, resolveFileName(request.fileName, format))

  const { chromium } = await loadPlaywright()
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ deviceScaleFactor: scale })
    page.setViewportSize({ width, height })
    await page.setContent(document.html, { waitUntil: 'load' })
    if (format === 'pdf') {
      await page.pdf({
        path: filePath,
        width: `${width}px`,
        height: `${height}px`,
        printBackground: true
      })
    } else {
      await page.screenshot({ path: filePath, fullPage: false })
    }
  } finally {
    await browser.close()
  }

  const info = await stat(filePath)
  return {
    format,
    filePath,
    width: Math.round(width * scale),
    height: Math.round(height * scale),
    bytes: info.size,
    renderedAt: new Date().toISOString()
  }
}

/** 每页一个 PNG：`${baseName}-p1.png`、`${baseName}-p2.png`…… */
export async function renderAllPagesPng(
  project: PublicationProject,
  outDir: string,
  baseName: string,
  scale = 1
): Promise<RenderResult[]> {
  await mkdir(outDir, { recursive: true })

  const { chromium } = await loadPlaywright()
  const browser = await chromium.launch({ headless: true })
  const results: RenderResult[] = []
  try {
    const page = await browser.newPage({ deviceScaleFactor: scale })
    for (const [index, projectPage] of project.pages.entries()) {
      const document = buildRenderedDocument(project, projectPage.id)
      page.setViewportSize({ width: document.width, height: document.height })
      await page.setContent(document.html, { waitUntil: 'load' })
      const filePath = join(outDir, `${baseName}-p${index + 1}.png`)
      await page.screenshot({ path: filePath, fullPage: false })
      const info = await stat(filePath)
      results.push({
        format: 'png',
        filePath,
        width: Math.round(document.width * scale),
        height: Math.round(document.height * scale),
        bytes: info.size,
        renderedAt: new Date().toISOString()
      })
    }
  } finally {
    await browser.close()
  }
  return results
}
