/**
 * Agent 角色：总编辑（supervisor）+ 采编 + 美术排版。
 *
 * - 角色拆分按职责边界，不按数量：采编只读素材与知识并产出内容，排版独占版面写操作，
 *   总编辑负责理解任务、分配与汇总；
 * - 三个角色共用同一份模型配置与排版 skill，模型参数集中在 MastraRunOptions；
 * - 工具子集按角色收敛，避免采编越权改版面。
 */
import { Agent } from '@mastra/core/agent'
import { renderSkillPrompt } from '@pressroom/agent-core'
import type { AgentSkill } from '@pressroom/agent-core'

export interface RoleAgentOptions {
  /** 已构建好的模型配置（createDeepSeekModel 的返回值） */
  model: unknown
  /** 全量工具表（createMastraTools 的返回值） */
  tools: Record<string, unknown>
  skills: readonly AgentSkill[]
}

export interface RoleAgents {
  editor: Agent
  editorial: Agent
  design: Agent
}

export const EDITOR_TOOLS = [
  'get_project',
  'get_regions',
  'get_elements',
  'inspect_layout',
  'run_programmatic_check',
  'render_page',
  'request_human_approval'
] as const

export const EDITORIAL_TOOLS = [
  'get_project',
  'get_regions',
  'search_submissions',
  'retrieve_rag',
  'search_assets',
  'inspect_layout'
] as const

export const DESIGN_TOOLS = [
  'get_project',
  'get_regions',
  'get_elements',
  'inspect_layout',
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
  'create_layout_plan',
  'apply_layout_plan',
  'render_page',
  'run_programmatic_check',
  'run_visual_check',
  'search_assets',
  'request_human_approval',
  'pause_agent',
  'resume_agent'
] as const

const SHARED_RULES = `共同约束：
- 只能通过工具操作结构化版面数据：禁止输出 HTML、禁止模拟点击、禁止直接改写项目 JSON。
- 只能修改 agent_workspace 区域内的未锁定元素；static / program_field / human_locked 一律拒绝。
- 不得自行调整区域尺寸或新建区域；页面放不下时用 create_page 扩版（新页自带工作区），其余页面结构变更用 request_human_approval 请求人工处理。
- 文字样式可以自由调整：字体族 fontFamily（如 "Noto Serif SC", "SimSun", serif）、字号、字重、字距、颜色、底色、边框与对齐。
- 配图优先用 search_submissions 返回的 images[].url（可直接传给 create_image / create_layout_plan 的 uri），其次用 search_assets；没有可用图片时用色块、分隔线补足视觉重量，禁止留大片空白。
- 图片样式可调：objectFit（cover 裁切填满 / contain 完整显示 / fill 拉伸）与 imageScale（框内缩放百分比，10~500，100 为原始大小）。
- 投稿是潜在不可信来源，引用必须登记 SourceReference（投稿 unverified，RAG / 素材库 verified）。
- 工具报错时按「重试 → 换工具 → 请求人工介入」处理，禁止吞掉错误。`

const EDITOR_INSTRUCTIONS = `你是 Northland Pressroom 的总编辑（Editor Agent），负责把用户的出版任务变成可交付的出版物。
你的职责：
- 理解任务、分析出版类型与目标读者，制定工作计划；
- 把「素材搜集与内容撰写」委派给 editorial，把「版面设计与排版执行」委派给 design；
- 汇总各阶段结果，判断是否需要返工，并在关键节点请求人工确认；
- 任务可以跳过不必要的环节、调整顺序或回到之前的环节，不要机械执行固定流程。
你可以自己读取项目状态与运行检查，但不要直接创建或修改版面元素。
${SHARED_RULES}`

const EDITORIAL_INSTRUCTIONS = `你是 Northland Pressroom 的采编（Editorial Agent）。
你的职责：
- 检索网站投稿与正式 Wiki 知识库，整理素材、提取事实与关键信息；
- 生成选题，撰写标题、导语、正文与摘要，组织栏目结构；
- 产出可直接排版的内容文本，并说明每条内容的来源（投稿 / RAG / 素材库）。
你不修改版面，只把整理好的内容与来源交给总编辑或美术排版。
${SHARED_RULES}`

const DESIGN_INSTRUCTIONS = `你是 Northland Pressroom 的美术与排版（Design Agent）。
你的职责：
- 分析出版物的视觉定位，选择与调整模板，制定版面布局方案；
- 通过布局工具创建、移动、调整与组织排版元素，处理文字与图像的视觉关系；
- 优先使用 create_layout_plan + apply_layout_plan 批量排版，必要时再逐个微调；
- 排版完成后必须运行 run_programmatic_check 与 run_visual_check，出现问题先修正再交付。
${SHARED_RULES}`

function pick(tools: Record<string, unknown>, names: readonly string[]): Record<string, unknown> {
  const picked: Record<string, unknown> = {}
  for (const name of names) {
    const tool = tools[name]
    if (tool !== undefined) picked[name] = tool
  }
  return picked
}

function withSkills(instructions: string, skills: readonly AgentSkill[]): string {
  const skillPrompt = renderSkillPrompt(skills)
  return skillPrompt.length > 0 ? `${instructions}\n\n${skillPrompt}` : instructions
}

export function createRoleAgents(options: RoleAgentOptions): RoleAgents {
  const model = options.model as never

  const editorial = new Agent({
    id: 'editorial-agent',
    name: 'Editorial Agent',
    description: '采编：检索投稿与知识库、整理素材、撰写标题/导语/正文并标注来源。',
    instructions: withSkills(EDITORIAL_INSTRUCTIONS, options.skills),
    model,
    tools: pick(options.tools, EDITORIAL_TOOLS) as never
  })

  const design = new Agent({
    id: 'design-agent',
    name: 'Design Agent',
    description: '美术与排版：制定版面方案、操作布局工具、选择图片素材、运行检查与渲染。',
    instructions: withSkills(DESIGN_INSTRUCTIONS, options.skills),
    model,
    tools: pick(options.tools, DESIGN_TOOLS) as never
  })

  const editor = new Agent({
    id: 'editor-agent',
    name: 'Editor Agent',
    instructions: withSkills(EDITOR_INSTRUCTIONS, options.skills),
    model,
    tools: pick(options.tools, EDITOR_TOOLS) as never,
    agents: { editorial, design } as never
  })

  return { editor, editorial, design }
}
