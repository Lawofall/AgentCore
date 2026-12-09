/**
 * 应用内路由常量 —— 跨页跳转与书签重定向共享。
 */

export const APP_PATHS = {
  files: "/files",
  toolbox: {
    root: "/toolbox",
    /** 装配「总」节：换份、摘要。 */
    overview: "/toolbox/overview",
    /** 旧装配「模型」节书签；落到货架首页。模型在输入框改。 */
    model: "/toolbox/model",
    /** 装配「工具」节。 */
    toolSwitches: "/toolbox/tools",
    /** 装配「信封」节。 */
    envelope: "/toolbox/envelope",
    mine: {
      skills: "/toolbox/mine/skills",
    },
    /** 旧官方深页。落到组装页，?tool= / ?skill= 打开读卡。 */
    official: "/toolbox/official",
    /** 旧说明书深页书签；?tool= / ?skill= 落到组装页读卡，其余收到交代。 */
    guides: "/toolbox/guides",
    /** MCP 插头。 */
    mcp: "/toolbox/mcp",
  },
  more: {
    model: "/more/model",
    models: "/more/models",
    providers: "/more/providers",
    search: "/more/search",
    usage: "/more/usage",
    general: "/more/general",
    shortcuts: "/more/shortcuts",
    about: "/more/about",
    subscription: "/more/subscription",
    legal: {
      terms: "/more/legal/terms",
      privacy: "/more/legal/privacy",
    },
  },
} as const;
