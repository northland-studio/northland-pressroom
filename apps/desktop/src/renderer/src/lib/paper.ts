export interface PaperPreset {
  id: string
  label: string
  widthMm: number
  heightMm: number
}

/** 常用纸张（毫米） */
export const PAPER_PRESETS: PaperPreset[] = [
  { id: 'a4', label: 'A4（210 × 297 mm）', widthMm: 210, heightMm: 297 },
  { id: 'a3', label: 'A3（297 × 420 mm）', widthMm: 297, heightMm: 420 },
  { id: 'b5', label: 'B5（176 × 250 mm）', widthMm: 176, heightMm: 250 },
  { id: 'k16', label: '16 开（185 × 260 mm）', widthMm: 185, heightMm: 260 },
  { id: 'k8', label: '8 开（260 × 368 mm）', widthMm: 260, heightMm: 368 },
  { id: 'custom', label: '自定义', widthMm: 0, heightMm: 0 }
]

export const DEFAULT_DPI = 300

/** 毫米 → 像素（四舍五入） */
export function mmToPx(mm: number, dpi: number): number {
  return Math.round((mm / 25.4) * dpi)
}

/** 像素 → 毫米（保留一位小数） */
export function pxToMm(px: number, dpi: number): number {
  return Math.round((px / dpi) * 25.4 * 10) / 10
}
