/**
 * 对话入口（空态）的文案与示例 —— 纯逻辑，便于单测。
 *
 * 入口只回答三件事：能直接说、说出来的事会自己长成一个 Agent、能把材料带进来。
 * 所以每个 Agent 只给「一句问候 + 一句说明 + 至多 3 条示例」，不堆卡片、不放导航：
 * 管理在侧栏，入口只负责让人开口。
 */

export interface AgentEntryCopy {
  greeting: string;
  hint: string;
  examples: string[];
}

/** 主 Agent 的示例：都指向「一件事」，而不是「一段聊天」。 */
const MASTER_EXAMPLES = [
  "把这份 PDF 里的关键条款整理成清单",
  "帮我搭一个每周复盘的固定流程",
  "查清「本地部署」这个方向最近的进展",
];

/** 子 Agent 已经有上下文，示例只用来提示「怎么继续」。 */
const AGENT_EXAMPLES = [
  "现在进展到哪一步了？",
  "把目前的结论整理成一页要点",
  "换个思路再试一次",
];

const MAX_GREETING_NAME = 24;

export function agentEntryCopy(opts: {
  isMaster: boolean;
  agentName?: string | null;
}): AgentEntryCopy {
  if (opts.isMaster) {
    return {
      greeting: "有什么事交给我处理？",
      hint: "随口问的直接答；需要持续跟进的事，我会开一个专属 Agent 在后台跑，完成或要你拍板时提示你。",
      examples: MASTER_EXAMPLES,
    };
  }
  const name = (opts.agentName ?? "").trim();
  return {
    greeting: name
      ? `继续推进「${truncate(name, MAX_GREETING_NAME)}」`
      : "继续推进这个事务",
    hint: "它有独立的 AGENT.md 与记忆；直接说下一步要做什么就行。",
    examples: AGENT_EXAMPLES,
  };
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;

/**
 * 从 AGENT.md 里摘一行「这个 Agent 在干什么」，给子 Agent 的空态用。
 *
 * 只取第一段有意义的话：跳过 frontmatter（那是描述何时查阅，不是事务本身）、
 * 标题（标题通常就是 Agent 名字，重复一遍等于没说）和分隔线；摘不出东西就返回
 * null —— 宁可少一行，也不拿「（暂无摘要）」占位。
 */
export function agentMdGist(
  markdown: string | null | undefined,
  opts: { exclude?: string | null } = {},
): string | null {
  const raw = (markdown ?? "").replace(FRONTMATTER_RE, "");
  const exclude = normalizeText(opts.exclude ?? "");
  for (const line of raw.split(/\r?\n/)) {
    const text = normalizeText(line);
    if (!text) continue;
    if (/^(?:[-*_]{3,}|={3,})$/.test(text)) continue;
    // 纯 Markdown 标题行跳过（`#` 已被 normalizeText 去掉，这里判原始行）。
    if (/^\s{0,3}#{1,6}\s/.test(line)) continue;
    if (!text) continue;
    if (exclude && text === exclude) continue;
    if (text.length < 2) continue;
    return truncate(text, 90);
  }
  return null;
}

/** 去掉 Markdown 装饰与多余空白，得到一句可展示的纯文本。 */
function normalizeText(line: string): string {
  return line
    .replace(/^[\s>]+/, "")
    .replace(/^#{1,6}\s*/, "")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
