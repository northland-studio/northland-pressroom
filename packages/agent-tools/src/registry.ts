import type { z } from 'zod'

/** REQUIRE 十三：Agent Tools 清单 */
export const AGENT_TOOL_NAMES = [
  'get_project',
  'get_regions',
  'get_elements',
  'get_element',
  'create_page',
  'create_text',
  'update_text',
  'create_image',
  'update_image',
  'move_element',
  'resize_element',
  'rotate_element',
  'delete_element',
  'group_elements',
  'ungroup_elements',
  'reorder_element',
  'create_region',
  'update_region',
  'delete_region',
  'set_page_background',
  'set_project_meta',
  'list_field_tokens',
  'create_layout_plan',
  'apply_layout_plan',
  'inspect_layout',
  'render_page',
  'run_programmatic_check',
  'run_visual_check',
  'search_submissions',
  'retrieve_rag',
  'search_assets',
  'request_human_approval',
  'pause_agent',
  'resume_agent'
] as const

export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number]

/** Agent 权限边界（REQUIRE 三十四） */
export type AgentPermission =
  | 'read_submission'
  | 'read_rag'
  | 'read_asset'
  | 'modify_workspace'
  | 'render'
  | 'run_check'
  | 'request_publish'

/** 默认需要人工确认的高风险工具 */
export const HIGH_RISK_TOOLS: AgentToolName[] = [
  'delete_element',
  'delete_region',
  'request_human_approval'
]

export interface AgentToolDefinition<I = unknown, O = unknown> {
  name: AgentToolName
  description: string
  input: z.ZodType<I>
  permission: AgentPermission
  requiresApproval?: boolean
  execute(input: I, ctx: unknown): Promise<O>
}
