import type { PublicationProject } from '@pressroom/publication-schema'

export type RenderFormat = 'png' | 'pdf'

export interface RenderRequest {
  project: PublicationProject
  format: RenderFormat
  /** 渲染缩放，1 = 原始像素 */
  scale?: number
  /** 输出目录（绝对路径） */
  outDir: string
  fileName?: string
}

export interface RenderResult {
  format: RenderFormat
  filePath: string
  width: number
  height: number
  bytes: number
  renderedAt: string
}

/** 渲染前必须先产出可检查的 HTML 文档，视觉检查与导出共用同一份 */
export interface RenderedDocument {
  html: string
  width: number
  height: number
}
