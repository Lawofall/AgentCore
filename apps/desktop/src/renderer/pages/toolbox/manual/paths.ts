/**
 * 应用内路由常量 —— 手册内容源 / SettingsTable / 深链唯一真相源。
 * 手册内禁止手写路由字符串，一律 import 本文件。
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
    manual: {
      root: "/toolbox/manual",
      intro: "/toolbox/manual/intro",
      collaboration: "/toolbox/manual/collaboration",
      mechanism: "/toolbox/manual/mechanism",
      reference: "/toolbox/manual/reference",
    },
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

/** Deep pages that leave the two-page shell (画布 / 手册). */
export const TOOLBOX_PAGE_BACK = {
  to: `${APP_PATHS.toolbox.root}#prompts`,
  label: "工具箱",
} as const;

export type ManualChapterId =
  | "intro"
  | "collaboration"
  | "mechanism"
  | "reference";

export const MANUAL_CHAPTER_PATHS: Record<ManualChapterId, string> = {
  intro: APP_PATHS.toolbox.manual.intro,
  collaboration: APP_PATHS.toolbox.manual.collaboration,
  mechanism: APP_PATHS.toolbox.manual.mechanism,
  reference: APP_PATHS.toolbox.manual.reference,
};
