import { MEMORY_SECTION, type T } from "./home";
import type { CaseStudy } from "./cases";

export const FEATURES = {
  delegate: {
    label: { zh: "一句话派活", en: "Delegate" },
    caption: {
      zh: "把几件事一起告诉主 Agent，它会分配给新建或已有的专属 Agent。",
      en: "Ask once. Your master agent starts new projects and picks up existing ones.",
    },
  },
  parallel: {
    label: { zh: "后台并行", en: "In parallel" },
    caption: {
      zh: "一项工作等你确认时，其他 Agent 仍在继续。",
      en: "While one task waits for approval, the others keep moving.",
    },
  },
  results: {
    label: { zh: "任务成果", en: "Results" },
    caption: {
      zh: "切换项目查看成果，展开执行过程就能看到引用的记忆。",
      en: "Select a project to see its output, the steps behind it and the notes it used.",
    },
  },
  memory: {
    label: { zh: "持续记忆", en: "Memory" },
    caption: {
      zh: "每个 Agent 都有自己的笔记，记得上次确认的细节。",
      en: "Each agent keeps its own notes so past decisions carry forward.",
    },
  },
};
export type Feature = keyof typeof FEATURES;

export const MASTER_PROFILE = {
  name: { zh: "主 Agent", en: "Master agent" },
  profile: [
    { zh: "直接回答简短的问题", en: "Answer quick questions directly" },
    { zh: "把持续的工作交给专属 Agent", en: "Delegate ongoing work to dedicated agents" },
    { zh: "汇总进度，提醒你处理待确认事项", en: "Report progress and flag decisions that need you" },
  ],
  topic: { zh: "共享偏好", en: "Shared preferences" },
  file: MEMORY_SECTION.cards[0].file,
  notes: MEMORY_SECTION.cards[0].lines,
};

export const WORKSPACE = {
  title: { zh: "一个入口，推进所有事。", en: "One inbox. Every project moving." },
  controls: { zh: "切换工作台演示", en: "Choose a workspace demo" },
  demo: { zh: "交互演示", en: "Interactive demo" },
  agents: { zh: "专属 Agent", en: "Your agents" },
  request: {
    zh: "帮我对比这三款笔记工具，再把本周的订单分析做成周报存到桌面。",
    en: "Compare these three note-taking apps and save this week’s order report to my desktop.",
  },
  assigned: {
    zh: "我安排了两个 Agent 同时处理。",
    en: "Two agents are working on these in parallel.",
  },
  running: { zh: "两份初稿都已生成，点开项目就能查看。", en: "Both drafts are ready. Select a project to see the result." },
  parallel: { zh: "查看两项工作的进展", en: "Show me how both tasks are going" },
  inspect: { zh: "看看竞品对比表", en: "Show me the comparison" },
  back: { zh: "回到主 Agent", en: "Back to the master agent" },
  open: { zh: "查看档案", en: "Open profile" },
  close: { zh: "关闭档案", en: "Close profile" },
  profile: { zh: "档案", en: "Profile" },
  memory: { zh: "记忆笔记", en: "Notes" },
  followUp: { zh: "示例追问", en: "Try asking" },
  permission: { zh: "允许将订单周报保存到桌面吗？", en: "Save the order report to the desktop?" },
  simulation: { zh: "仅为演示，不会写入文件。", en: "Simulation only. No file will be saved." },
  allow: { zh: "批准并继续", en: "Approve" },
  deny: { zh: "拒绝", en: "Decline" },
  reset: { zh: "重新选择", en: "Choose again" },
};

export const STATUS = {
  waiting: { zh: "待确认", en: "Needs approval" },
  running: { zh: "复核中", en: "In review" },
  done: { zh: "已完成", en: "Complete" },
  denied: { zh: "未保存", en: "Not saved" },
};
export type Decision = "waiting" | "done" | "denied";
export const REPORT_PROGRESS: Record<Decision, T> = {
  waiting: {
    zh: "订单增长了 24%。周报已生成，等你确认是否保存。",
    en: "Orders rose 24%. The report is ready and waiting for permission to save.",
  },
  done: {
    zh: "已模拟保存订单周报到桌面。",
    en: "Saving the order report to the desktop was simulated.",
  },
  denied: {
    zh: "没有写入桌面，仍可在这里查看周报。",
    en: "Nothing was saved to the desktop. The report is still available here.",
  },
};

export const PROJECTS = {
  research: {
    assignment: { zh: "新建调研 Agent，参考上次访谈对比三款工具", en: "A new agent will compare the tools using your interview notes" },
    progress: { zh: "对比表已整理好，正在复核三款工具的导出限制。", en: "The comparison is ready. I’m double-checking export limits." },
    topic: { zh: "团队访谈结论", en: "Team interviews" },
    notes: [
      { zh: "出差断网时也要能编辑笔记", en: "Editing needs to work offline during travel" },
      { zh: "区分实时协作和评论功能", en: "Distinguish live editing from comments" },
      { zh: "迁移前先确认能否整库导出", en: "Check for full-library export before migrating" },
    ],
  },
  data: {
    assignment: { zh: "交给周报 Agent，沿用上次确认的统计口径", en: "Your reporting agent will use last week’s counting rules" },
    topic: { zh: "每周订单统计口径", en: "Weekly reporting rules" },
    notes: [
      { zh: "按订单号去重", en: "Count each order ID once" },
      { zh: "排除退款和测试订单", en: "Exclude refunds and test orders" },
      { zh: "按支付日期分周统计", en: "Group orders by payment week" },
    ],
  },
  development: {
    topic: { zh: "发布说明写作约定", en: "Writing guidelines" },
    notes: MEMORY_SECTION.cards[2].lines,
  },
} satisfies Record<CaseStudy["id"], { topic: T; notes: readonly T[]; assignment?: T; progress?: T }>;
