/**
 * 应用内路由常量 —— 跨页跳转共享。
 */

export const APP_PATHS = {
  more: {
    knowledge: "/more/knowledge",
    envelope: "/more/envelope",
    models: "/more/models",
    search: "/more/search",
    mcp: "/more/mcp",
    usage: "/more/usage",
    general: "/more/general",
    shortcuts: "/more/shortcuts",
    about: "/more/about",
    legal: {
      terms: "/more/legal/terms",
      privacy: "/more/legal/privacy",
    },
  },
} as const;
