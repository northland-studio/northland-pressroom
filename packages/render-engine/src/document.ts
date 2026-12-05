/**
 * 结构化项目 → 独立 HTML 文档。
 *
 * 纯函数、无 I/O、确定性：同一项目必然产出逐字节相同的 HTML（无时间戳、无随机 id），
 * 因此视觉检查与导出可以共用同一份文档，也便于回归比对。
 * Agent 不允许直接产出 HTML 覆盖页面，页面永远由这里的结构化元素生成。
 *
 * 区域（regions）只是编辑脚手架，不进入最终版面：这里不画任何区域轮廓，
 * static 区域的内容就是落在其中的元素本身。
 */
import type {
  BackgroundAsset,
  ElementStyle,
  PublicationElement,
  PublicationProject
} from '@pressroom/publication-schema'
import type { RenderedDocument } from './types'

const DEFAULT_FONT_STACK = '-apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'

const DEFAULT_COLOR = '#000000'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 样式值可能来自不可信投稿：去掉能逃逸出当前声明的字符 */
function cssValue(value: string): string {
  return value
    .replace(/[;{}<>\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function num(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback
}

function px(value: number): string {
  return `${num(value)}px`
}

/** 只放行项目里已有的图片地址；脚本类协议一律丢弃 */
function safeUri(uri: string): string {
  const trimmed = uri.trim()
  const probe = trimmed.replace(/\s+/g, '').toLowerCase()
  if (probe.startsWith('javascript:') || probe.startsWith('vbscript:')) return ''
  if (probe.startsWith('data:') && !probe.startsWith('data:image/')) return ''
  return trimmed
}

function firstNonEmpty(...values: (string | undefined)[]): string {
  for (const value of values) {
    if (value !== undefined && value.trim().length > 0) return value
  }
  return ''
}

/**
 * RichText 只放行 <b> <i> <u> <br> <p> 五类排版标签：
 * 先整体转义，再把已转义的白名单标签还原，其余一律保持转义后的字面文本。
 * 带属性的标签（如 <b onclick=...>）不匹配白名单，因此投稿里的脚本与属性不可能进入页面。
 */
const SAFE_RICH_TEXT_TAG = /&lt;(\/?)(b|i|u|br|p)\s*\/?&gt;/gi

function renderRichText(content: string): string {
  return escapeHtml(content).replace(SAFE_RICH_TEXT_TAG, '<$1$2>')
}

/** 程序化字段：优先取项目元数据，其次取元素自身内容，页码默认 1 */
function resolveText(element: PublicationElement, project: PublicationProject): string {
  switch (element.type) {
    case 'PageNumber':
      return firstNonEmpty(element.content, '1')
    case 'DateField':
      return firstNonEmpty(project.metadata.date, element.content)
    case 'IssueNumber':
      return firstNonEmpty(project.metadata.issue, project.issue, element.content)
    default:
      return element.content
  }
}

/** content 可以是图片地址，也可以是 project.assets 里的资源 id */
function resolveImageUri(element: PublicationElement, project: PublicationProject): string {
  const content = element.content.trim()
  if (content.length === 0) return ''
  const asset = project.assets.find((candidate) => candidate.id === content)
  return safeUri(asset ? asset.uri : content)
}

function dividerThickness(element: PublicationElement): number {
  return Math.min(Math.max(num(element.height, 1), 1), 2)
}

function dividerColor(style: ElementStyle): string {
  return cssValue(firstNonEmpty(style.borderColor, style.color) || DEFAULT_COLOR)
}

function geometryDeclarations(element: PublicationElement): string[] {
  return [
    'position: absolute',
    `left: ${px(element.x)}`,
    `top: ${px(element.y)}`,
    `width: ${px(element.width)}`,
    `height: ${px(element.height)}`,
    'box-sizing: border-box',
    'overflow: hidden',
    `transform: rotate(${num(element.rotation)}deg)`,
    `z-index: ${Math.trunc(num(element.zIndex))}`
  ]
}

function styleDeclarations(style: ElementStyle, withBorder = true): string[] {
  const out: string[] = []
  if (style.fontFamily !== undefined) out.push(`font-family: ${cssValue(style.fontFamily)}`)
  if (style.fontSize !== undefined) out.push(`font-size: ${px(style.fontSize)}`)
  if (style.fontWeight !== undefined) out.push(`font-weight: ${num(style.fontWeight)}`)
  if (style.lineHeight !== undefined) out.push(`line-height: ${num(style.lineHeight)}`)
  if (style.letterSpacing !== undefined) out.push(`letter-spacing: ${px(style.letterSpacing)}`)
  if (style.textAlign !== undefined) out.push(`text-align: ${style.textAlign}`)
  if (style.color !== undefined) out.push(`color: ${cssValue(style.color)}`)
  if (style.backgroundColor !== undefined) {
    out.push(`background-color: ${cssValue(style.backgroundColor)}`)
  }
  if (withBorder && style.borderWidth !== undefined && style.borderWidth > 0) {
    const color = cssValue(style.borderColor ?? DEFAULT_COLOR)
    out.push(`border: ${px(style.borderWidth)} solid ${color}`)
  }
  if (style.borderRadius !== undefined) out.push(`border-radius: ${px(style.borderRadius)}`)
  if (style.opacity !== undefined) out.push(`opacity: ${num(style.opacity, 1)}`)
  if (style.objectFit !== undefined) out.push(`object-fit: ${style.objectFit}`)
  return out
}

const TEXT_EXTRA = ['white-space: pre-wrap', 'overflow-wrap: break-word']

function renderElement(element: PublicationElement, project: PublicationProject): string {
  const attributes =
    `class="el el-${element.type.toLowerCase()}"` +
    ` data-element-id="${escapeHtml(element.id)}"` +
    ` data-element-type="${element.type}"`
  const style = (extra: string[] = [], withBorder = true): string =>
    [
      ...geometryDeclarations(element),
      ...styleDeclarations(element.style, withBorder),
      ...extra
    ].join('; ')

  switch (element.type) {
    case 'Text':
    case 'Caption':
    case 'PageNumber':
    case 'DateField':
    case 'IssueNumber':
      return `<div ${attributes} style="${style(TEXT_EXTRA)}">${escapeHtml(resolveText(element, project))}</div>`
    case 'RichText':
      return `<div ${attributes} style="${style(TEXT_EXTRA)}">${renderRichText(element.content)}</div>`
    case 'Image': {
      const uri = resolveImageUri(element, project)
      const src = uri.length > 0 ? ` src="${escapeHtml(uri)}"` : ''
      return `<img ${attributes}${src} alt="" style="${style(['display: block'])}">`
    }
    case 'Shape':
      return `<div ${attributes} style="${style()}"></div>`
    case 'Divider':
      return `<div ${attributes} style="${style([`border-top: ${px(dividerThickness(element))} solid ${dividerColor(element.style)}`], false)}"></div>`
    case 'Group':
      // 子元素是独立元素，各自渲染；编组本身只留一个不可见的定位容器
      return `<div ${attributes} style="${geometryDeclarations(element).join('; ')}"></div>`
  }
}

function renderBackground(background: BackgroundAsset | undefined): string {
  if (!background) return ''
  const uri = safeUri(background.uri)
  if (uri.length === 0) return ''
  const declarations = [
    'position: absolute',
    'left: 0',
    'top: 0',
    'width: 100%',
    'height: 100%',
    'object-fit: fill',
    'z-index: 0'
  ]
  if (background.opacity !== undefined) {
    declarations.push(`opacity: ${num(background.opacity, 1)}`)
  }
  return `<img class="page-background" src="${escapeHtml(uri)}" alt="" style="${declarations.join('; ')}">`
}

/** 按 zIndex 稳定排序（不改动传入的数组） */
function orderedElements(elements: PublicationElement[]): PublicationElement[] {
  return elements
    .map((element, index) => ({ element, index }))
    .sort((a, b) => a.element.zIndex - b.element.zIndex || a.index - b.index)
    .map((entry) => entry.element)
}

export function buildRenderedDocument(project: PublicationProject): RenderedDocument {
  const { width, height } = project.canvas
  const page = [
    renderBackground(project.background),
    ...orderedElements(project.elements)
      .filter((element) => element.visible)
      .map((element) => renderElement(element, project))
  ].filter((markup) => markup.length > 0)

  const html = [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(firstNonEmpty(project.metadata.title, project.title))}</title>`,
    '<style>',
    'html, body { margin: 0; padding: 0; background: #fff; }',
    `body { font-family: ${DEFAULT_FONT_STACK}; }`,
    '</style>',
    '</head>',
    '<body>',
    `<div class="page" style="position: relative; overflow: hidden; background: #fff; width: ${px(width)}; height: ${px(height)};">`,
    ...page,
    '</div>',
    '</body>',
    '</html>'
  ].join('\n')

  return { html, width, height }
}
