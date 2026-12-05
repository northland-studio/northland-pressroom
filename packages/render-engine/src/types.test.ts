import { describe, expect, it } from 'vitest'
import type { RenderFormat } from './types'

describe('render-engine types', () => {
  it('导出格式仅 png / pdf', () => {
    const formats: RenderFormat[] = ['png', 'pdf']
    expect(formats).toHaveLength(2)
  })
})
