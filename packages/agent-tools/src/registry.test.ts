import { describe, expect, it } from 'vitest'
import { AGENT_TOOL_NAMES, HIGH_RISK_TOOLS } from './registry'

describe('agent-tools registry', () => {
  it('覆盖 REQUIRE 要求的工具', () => {
    expect(AGENT_TOOL_NAMES).toContain('create_text')
    expect(AGENT_TOOL_NAMES).toContain('apply_layout_plan')
    expect(AGENT_TOOL_NAMES).toContain('run_visual_check')
    expect(AGENT_TOOL_NAMES).toContain('request_human_approval')
    expect(new Set(AGENT_TOOL_NAMES).size).toBe(AGENT_TOOL_NAMES.length)
  })

  it('高风险工具必须在清单内', () => {
    for (const tool of HIGH_RISK_TOOLS) {
      expect(AGENT_TOOL_NAMES).toContain(tool)
    }
  })
})
