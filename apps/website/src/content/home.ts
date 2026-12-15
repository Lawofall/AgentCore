/**
 * NEXUS 官网首页双语文案单一真相源。
 *
 * 所有产品术语与能力边界严格对齐 docs/spec/产品定位与术语.md、
 * docs/spec/Agent调度与引擎.md、docs/spec/记忆上下文与工具.md，
 * 叙事面向熟悉日常 AI 工具的泛知识工作者。
 */
export type Lang = "zh" | "en";

export type T = { zh: string; en: string };

export const BRAND = "NEXUS";

export const NAV: { href: string; label: T }[] = [
  { href: "#workspace", label: { zh: "产品能力", en: "Features" } },
  { href: "#cases", label: { zh: "应用场景", en: "Use cases" } },
  { href: "#faq", label: { zh: "常见问题", en: "FAQ" } },
];

export const COMMON_CTA = {
  downloadDesktop: { zh: "下载 NEXUS", en: "Download NEXUS" },
  downloadForPlatform: { zh: "下载 {platform} 版", en: "Download for {platform}" },
  allDownloads: { zh: "全部平台", en: "All platforms" },
  menu: { zh: "导航菜单", en: "Navigation" },
  backHome: { zh: "返回首页", en: "Back to home" },
  githubReleases: { zh: "发布记录", en: "Releases" },
} satisfies Record<string, T>;

/* ── 1 · Hero ───────────────────────────────────────────────── */

export const HERO = {
  titlePrefix: { zh: "一个人，", en: "One person. " },
  titleEmphasis: { zh: "一支 AI 团队。", en: "An AI team." },
  lead: {
    zh: "你只需对一个主 Agent 说话。它会为每项持续工作建立专属 Agent，在后台分头推进，记住每件事的进展。",
    en: "Talk to one master agent. It creates a dedicated agent for each ongoing project, runs them in parallel, and remembers where everything left off.",
  },
  demo: { zh: "查看演示", en: "Explore demo" },
  explore: { zh: "向下探索", en: "Scroll to explore" },
};

/* 工作台和应用场景的双语示例分别维护在 workspace.ts 和 cases.ts。 */

/* ── 3 · 本地记忆 ─────────────────────────────────────────── */

export const MEMORY_SECTION = {
  headline: {
    zh: "AI 记住了什么，\n你看得见。",
    en: "See what your\nagents remember.",
  },
  lead: {
    zh: "NEXUS 把你的偏好、工作进展和项目经验写成笔记。上次确认过的细节，下次可以接着用。",
    en: "NEXUS keeps notes on your preferences, progress and project decisions so you can pick up where you left off.",
  },
  benefits: [
    {
      title: { zh: "本地存储", en: "Stored locally" },
      text: { zh: "记忆以 Markdown 文件保存在电脑上。", en: "Plain Markdown files live on your computer." },
    },
    {
      title: { zh: "透明可控", en: "In your hands" },
      text: { zh: "随时打开、修改或删除任意一条记录。", en: "Read, edit or delete any entry at any time." },
    },
    {
      title: { zh: "持续积累", en: "Built over time" },
      text: { zh: "每个项目都有自己的进展和经验记录。", en: "Each project keeps its own history and notes." },
    },
  ],
  examples: { zh: "本地记忆示例", en: "Local memory examples" },
  cards: [
    {
      title: { zh: "个人偏好", en: "My preferences" },
      file: "SHARED.md",
      lines: [
        { zh: "先给结论，再写下一步建议", en: "Lead with conclusions and next steps" },
        { zh: "表格只保留关键指标", en: "Keep tables focused on key figures" },
        { zh: "交付文件放在对应的项目目录里", en: "Save each file in its project folder" },
      ],
    },
    {
      title: { zh: "工作进展", en: "Work in progress" },
      file: "AGENT.md",
      lines: [
        { zh: "已提取本季营收、毛利与现金流", en: "Extracted revenue, margin and cash flow" },
        { zh: "等你确认是否读取上季基准表", en: "Awaiting access to last quarter’s figures" },
        { zh: "下一步生成季度对照表和摘要", en: "Next, prepare the comparison and summary" },
      ],
    },
    {
      title: { zh: "项目经验", en: "Project notes" },
      file: "memory/tone-guide.md",
      lines: [
        { zh: "每周更新说明只写用户能感知的变化", en: "Keep release notes to user-facing changes" },
        { zh: "每条用动词开头，写清对用户的好处", en: "Start with a verb and explain the benefit" },
        { zh: "发布前删去内部代号和技术术语", en: "Remove internal names and jargon" },
      ],
    },
  ],
};

/* ── 4 · 常见问题（围绕 NEXUS 的独特机制） ────────────────── */

export const FAQ = {
  title: { zh: "常见问题", en: "Frequently asked questions" },
  items: [
    {
      question: {
        zh: "每件事都要新建一个 Agent 吗？",
        en: "Do I need to create an agent for every task?",
      },
      answer: {
        zh: "不用你手动建。随口问一句，主 Agent 当场回答；独立或需要持续跟进的事，主 Agent 会自动创建专属 Agent，或者直接续派给之前负责这件事的那个。拿不准该找谁时，永远只找主 Agent 就行。",
        en: "You never have to create one by hand. Quick questions get answered right away by the master agent; independent or ongoing work is routed to a new or existing dedicated agent. Whenever you are unsure where something belongs, just tell the master agent.",
      },
    },
    {
      question: {
        zh: "这和在聊天 AI 里多开几个对话、或者建项目文件夹有什么区别？",
        en: "How is this different from multiple chat threads or project folders?",
      },
      answer: {
        zh: "传统对话只是静态的聊天记录，切走就停、聊久了就忘，彼此之间也互不相通。NEXUS 的每个 Agent 都是独立运转的工作单元：能在后台同时干活、自己维护一页随时更新的进展档案，需要时还可以只读查阅你另一件事的结论，不用你来回复制粘贴。",
        en: "Chat threads are passive logs—they stop when you leave, lose track as they grow, and stay blind to each other. In NEXUS, each agent is an active workspace that runs in the background, maintains a living summary of progress, and can read conclusions from your other projects when needed.",
      },
    },
    {
      question: {
        zh: "我需要自己写人设提示词，或者编排多 Agent 工作流吗？",
        en: "Do I have to write role prompts or wire up multi-agent workflows?",
      },
      answer: {
        zh: "完全不用。NEXUS 里的 Agent 不是“扮演产品经理”的固定人设，也不是要你提前画好的流程图——它们是按你的真实工作自然长出来的。而且只有主 Agent 负责拆解和派活，不会出现 Agent 一层套一层、越跑越乱的情况。",
        en: "Not at all. Agents in NEXUS are not role-play personas or drag-and-drop flowcharts—they grow organically around your real projects. Only the master agent delegates work, so tasks never spiral into unpredictable nested chains.",
      },
    },
    {
      question: {
        zh: "事情做久了，Agent 会不会越聊越笨，或者和别的事串味？",
        en: "Will an agent lose track over time, or mix up different projects?",
      },
      answer: {
        zh: "每个 Agent 默认只带着自己这件事的一页纸近况和相关笔记，不背其他项目的包袱，也不会拿几周前的旧聊天覆盖你刚定好的新结论。如果它记偏了，你不用在对话里反复提醒，直接打开笔记改掉就行。",
        en: "Each agent only carries its own concise project brief and topic notes, keeping contexts clean and isolated. Old chat messages never override current decisions—and if something looks off, just edit the note directly.",
      },
    },
    {
      question: {
        zh: "事情做完了，那些 Agent 怎么处理？删掉会丢文件吗？",
        en: "What happens when a project wraps up? Does deleting an agent remove my files?",
      },
      answer: {
        zh: "以后还会反复做的事（比如季度复盘、每周更新），留着它，下次回来直接接着干。彻底结束的事直接删除即可——删掉的只是 Agent 自己的记忆档案，工作目录里的文档、表格和产出文件都会完整保留。",
        en: "For recurring work like quarterly reviews or weekly updates, keep the agent around and pick up next time. When something is truly done, delete it freely—only the agent's own memory notes are removed, while every document and deliverable in your working folder stays intact.",
      },
    },
  ],
};

/* ── 5 · 底部下载收口 & 页脚 ────────────────────────────────── */

export const CLOSING = {
  headline: {
    zh: "下一个任务，直接交给 NEXUS。",
    en: "Hand your next task to NEXUS.",
  },
};

export const FOOTER = {
  tagline: {
    zh: "按事情自我组织的 AI 工作空间。",
    en: "A self-organizing AI workspace, built around your work.",
  },
  license: {
    zh: "基于 FSL-1.1-ALv2 许可发布",
    en: "Licensed under FSL-1.1-ALv2",
  },
  links: {
    product: { zh: "产品", en: "Product" },
    resources: { zh: "获取", en: "Get NEXUS" },
  },
};

export const NOT_FOUND = {
  eyebrow: { zh: "404 · 页面不存在", en: "404 · NOT FOUND" },
  title: { zh: "没有找到这个页面", en: "This page could not be found" },
  lead: {
    zh: "链接可能已随版本更新移动。你可以返回首页，或直接前往下载 NEXUS 桌面客户端。",
    en: "The link may have moved during an update. Head back home or jump straight to the desktop downloads.",
  },
};
