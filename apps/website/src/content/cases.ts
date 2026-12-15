import type { T } from "./home";

const text = (zh: string, en: string): T => ({ zh, en });

export const CASES = {
  title: text("看看 NEXUS 能帮你做什么。", "What can NEXUS do for you?"),
  open: text("在工作台查看", "View in workspace"),
  back: text("返回应用场景", "Back to use cases"),
  process: text("查看执行过程", "View steps"),
  memory: text("已引用记忆", "Memory used"),
  demo: text("本地演示 · 使用预设示例数据", "Local demo · Sample data"),
  download: text("下载 Markdown", "Download Markdown"),
  items: [
    {
      id: "research",
      label: text("市场调研", "Research"),
      title: text("市场调研与竞品分析", "Market research"),
      description: text("沿用上次的评估标准，对比三款笔记工具，找出值得优先解决的问题。",
        "Compare three note-taking tools against your existing criteria and find an opportunity."),
      prompt: text("用上次访谈里大家最在意的三个问题，对比这三款笔记工具，给出下一版的产品建议。",
        "Compare these three note-taking apps against the top three needs from our interviews. What should we build next?"),
      steps: [
        {
          label: text("整理产品资料", "Read product briefs"),
          detail: text("从三份产品介绍中提取使用场景、功能和限制。", "Extracting use cases, capabilities and limits from three briefs."),
        },
        {
          label: text("沿用访谈结论", "Recall interviews"),
          file: "memory/interviews.md",
          detail: text("上次访谈里，团队最关心离线编辑、多人协作和资料迁移。", "The team prioritizes offline editing, collaboration and easy migration."),
        },
        {
          label: text("对齐评估标准", "Compare features"),
          detail: text("将离线编辑和只读访问分开记录，逐项核对协作和导出方式。", "Distinguishing offline editing from read-only access and checking export formats."),
        },
        {
          label: text("提炼产品建议", "Find opportunities"),
          detail: text("检查三种需求能否在同一款工具里得到满足。", "Checking whether a single app meets all three needs."),
        },
      ],
      result: text("团队笔记工具对比", "Team notebook comparison"),
      columns: [text("产品", "App"), text("离线", "Offline"), text("协作", "Sharing"), text("导出", "Export")],
      rows: [
        [text("工具 A", "App A"), text("编辑", "Edit"), text("评论", "Comments"), text("Markdown", "Markdown")],
        [text("工具 B", "App B"), text("只读", "View"), text("实时", "Live"), text("PDF", "PDF")],
        [text("工具 C", "App C"), text("编辑", "Edit"), text("实时", "Live"), text("单篇", "Single file")],
      ],
      takeaway: text("工具 C 同时支持离线编辑与实时协作，但迁移时要逐篇导出。建议下一版优先试做整库 Markdown 导出。",
        "App C supports offline editing and live collaboration, but exports one file at a time. Prototype a full Markdown export first."),
    },
    {
      id: "data",
      label: text("数据分析", "Data analysis"),
      title: text("数据整理与报告生成", "Data and reporting"),
      description: text("整理两周订单，拆出各渠道的增长贡献，生成一份周会能直接用的简报。",
        "Clean two weeks of orders and turn channel performance into a meeting-ready report."),
      prompt: text("按上周的口径比较两周订单，找出增长来源，把周报存到桌面。",
        "Use last week’s rules to explain order growth and save the weekly report to my desktop."),
      steps: [
        {
          label: text("合并订单表", "Combine sheets"),
          detail: text("统一两张表里的订单编号、渠道名称和日期格式。", "Matching order IDs, channel names and dates across both sheets."),
        },
        {
          label: text("读取统计口径", "Recall counting rules"),
          file: "memory/orders.md",
          detail: text("按订单号去重，排除退款和测试订单，再按支付日期归入对应周。", "Counting unique paid orders by payment date and excluding refunds and test orders."),
        },
        {
          label: text("计算渠道增量", "Compare channels"),
          detail: text("分别计算自然搜索、直接访问和合作渠道的净变化。", "Measuring net changes from organic search, direct visits and partners."),
        },
        {
          label: text("生成数据周报", "Write the brief"),
          detail: text("核对渠道小计和两周总量，标出增长贡献最大的渠道。", "Checking totals and highlighting the largest contributor to growth."),
        },
      ],
      result: text("每周订单简报", "Weekly order report"),
      columns: [text("渠道", "Channel"), text("上周", "Last week"), text("本周", "This week"), text("增量", "Change")],
      rows: [
        { name: text("自然搜索", "Search"), previous: 120, current: 168 },
        { name: text("直接访问", "Direct"), previous: 80, current: 96 },
        { name: text("合作渠道", "Partners"), previous: 50, current: 46 },
      ],
      takeaway: text("订单从 250 单增至 310 单，环比增长 24%。自然搜索贡献了 48 单，占净增长的 80%。建议下周优先分析带来订单的搜索词。",
        "Orders rose 24%, from 250 to 310. Search accounted for 48 of the 60 extra orders (80%). Review converting search terms next week."),
    },
    {
      id: "development",
      label: text("项目维护", "Development"),
      title: text("软件开发与项目维护", "Software maintenance"),
      description: text("从合并记录中挑出用户关心的变化，沿用项目的写作风格，整理发布说明。",
        "Turn merged changes into release notes that follow your project’s style guide."),
      prompt: text("帮我整理本周合并的改动，按以往格式写一份 2.4 版更新说明，给普通用户看。",
        "Write public release notes for version 2.4 from this week’s merged changes. Use our usual format."),
      steps: [
        {
          label: text("梳理合并记录", "Review changes"),
          detail: text("汇总本周的功能、性能优化、问题修复和内部调整。", "Grouping new features, improvements, fixes and internal changes."),
        },
        {
          label: text("沿用写作约定", "Recall the style guide"),
          file: "memory/tone-guide.md",
          detail: text("用动词开头，讲清用户能做什么，省略内部代号。", "Lead with verbs, describe user benefits and omit internal names."),
        },
        {
          label: text("筛选用户可见改动", "Filter internal work"),
          detail: text("保留批量导出、列表加载和断网编辑三项变化。", "Keeping changes to bulk export, list loading and offline editing."),
        },
        {
          label: text("编写更新说明", "Draft release notes"),
          detail: text("按新增、优化和修复三个小节排版，生成 Markdown 文件。", "Formatting the changes as a Markdown file with three sections."),
        },
      ],
      result: text("笔记应用 2.4 更新说明", "Notebook 2.4 release notes"),
      sections: [
        { title: text("新增功能", "New"), body: text("一次选中多篇笔记，批量导出为 Markdown 文件。", "Select several notes and export them together as Markdown.") },
        { title: text("体验优化", "Improved"), body: text("打开大型笔记库时，先显示最近编辑的内容，其他笔记随后加载。", "See recent edits first while the rest of a large library loads.") },
        { title: text("问题修复", "Fixed"), body: text("修复了恢复网络连接后，离线编辑的笔记偶尔重复出现的问题。", "Fixed an issue that sometimes duplicated offline edits after reconnecting.") },
      ],
    },
  ],
} as const;

export type CaseStudy = (typeof CASES.items)[number];
