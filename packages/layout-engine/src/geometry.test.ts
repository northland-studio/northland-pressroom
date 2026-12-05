import { describe, expect, it } from 'vitest'
import { contains, intersectionArea, intersects, toBox } from './geometry'

const a = toBox({ x: 0, y: 0, width: 100, height: 100 })
const b = toBox({ x: 50, y: 50, width: 100, height: 100 })
const inside = toBox({ x: 10, y: 10, width: 20, height: 20 })

describe('layout-engine geometry', () => {
  it('contains 判定完全包含', () => {
    expect(contains(a, inside)).toBe(true)
    expect(contains(a, b)).toBe(false)
  })

  it('intersects 判定相交', () => {
    expect(intersects(a, b)).toBe(true)
    expect(intersects(a, inside)).toBe(true)
    expect(intersects(a, toBox({ x: 200, y: 200, width: 10, height: 10 }))).toBe(false)
  })

  it('intersectionArea 计算重叠面积', () => {
    expect(intersectionArea(a, b)).toBe(2500)
    expect(intersectionArea(a, inside)).toBe(400)
  })
})
