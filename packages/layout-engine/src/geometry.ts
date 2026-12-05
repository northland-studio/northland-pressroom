import type { PublicationElement, PublicationRegion } from '@pressroom/publication-schema'

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export function toBox(target: {
  x: number
  y: number
  width: number
  height: number
}): Box {
  return { x: target.x, y: target.y, width: target.width, height: target.height }
}

export function right(box: Box): number {
  return box.x + box.width
}

export function bottom(box: Box): number {
  return box.y + box.height
}

/** a 是否完全落在 b 内 */
export function contains(outer: Box, inner: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    right(inner) <= right(outer) &&
    bottom(inner) <= bottom(outer)
  )
}

export function intersects(a: Box, b: Box): boolean {
  return a.x < right(b) && right(a) > b.x && a.y < bottom(b) && bottom(a) > b.y
}

export function intersectionArea(a: Box, b: Box): number {
  const w = Math.min(right(a), right(b)) - Math.max(a.x, b.x)
  const h = Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

export function elementRegion(
  element: PublicationElement,
  regions: PublicationRegion[]
): PublicationRegion | null {
  if (!element.regionId) return null
  return regions.find((r) => r.id === element.regionId) ?? null
}
