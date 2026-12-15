/**
 * 输入框里的 `@` 引用（工作目录文件）。
 *
 * 只做一件事：把「工作目录里有这个文件」这条事实带进一句话里，让 Agent 知道该读谁。
 * 因此不解析、不预览、不把文件塞进附件——`@相对路径` 就是全部载荷；范围也只到
 * 工作目录的文件（目录与历史消息留给后续，别在入口第一版里堆功能）。
 *
 * 索引由 {@link loadWorkspaceMentionIndex} 一次性抓取：根目录 + 两层子目录，
 * 有明确上限，宁可少列也不在打字时卡住主线程。
 */
import type { WorkspaceEntry, WorkspaceListResponse } from "@/services/agents";

export interface MentionEntry {
  /** 工作目录相对路径（POSIX 分隔符），插入正文时原样使用。 */
  relPath: string;
  /** 文件名（含扩展名），用于「名字前缀」优先匹配与展示。 */
  name: string;
  mtimeMs: number | null;
}

export interface MentionTrigger {
  /** `@` 在文本里的下标。 */
  start: number;
  /** 光标位置（查询词的右端）。 */
  end: number;
  query: string;
}

/** 一次索引的抓取上限——超了就截断，不递归到用户等不及。 */
export const MENTION_MAX_ENTRIES = 240;
export const MENTION_MAX_DEPTH = 2;
export const MENTION_MAX_DIRS_PER_LEVEL = 16;
export const MENTION_MAX_QUERY = 60;
export const MENTION_SUGGESTION_LIMIT = 8;

/** 目录名黑名单：索引里永远不值得出现的“文件”。 */
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".venv",
  "venv",
  "__pycache__",
  "dist",
  "build",
  "out",
  "target",
  ".next",
  ".cache",
  ".trash",
]);

/** `@` 前允许的字符：句首、空白或中文标点。`foo@bar` 这类别当引用。 */
const MENTION_BOUNDARY = /[\s（(【「『，。；：、,;:]/;

/**
 * 光标前是否正处在一个 `@` 查询里。
 *
 * 规则：从光标往前找最近的 `@`，两者之间不能有空白；`@` 前面必须是句首或分隔符，
 * 否则是邮箱/账号名，不是引用。
 */
export function mentionQueryAt(
  text: string,
  caret: number,
): MentionTrigger | null {
  const end = Math.max(0, Math.min(caret, text.length));
  const start = text.lastIndexOf("@", end - 1);
  if (start < 0) return null;
  if (start > 0 && !MENTION_BOUNDARY.test(text[start - 1])) return null;
  for (let i = start + 1; i < end; i += 1) {
    if (/\s/.test(text[i])) return null;
  }
  const query = text.slice(start + 1, end);
  if (query.length > MENTION_MAX_QUERY) return null;
  return { start, end, query };
}

/** 把 `@查询词` 换成 `@相对路径 `，返回新文本与新的光标位置。 */
export function applyMention(
  text: string,
  trigger: MentionTrigger,
  entry: Pick<MentionEntry, "relPath">,
): { text: string; caret: number } {
  // 后面已经有一个空格就不再补，免得多出一个空档（`@合同 的要点`）。
  const gap = text[trigger.end] === " " ? "" : " ";
  const inserted = `@${entry.relPath}${gap}`;
  const next = `${text.slice(0, trigger.start)}${inserted}${text.slice(trigger.end)}`;
  return { text: next, caret: trigger.start + inserted.length };
}

/** 匹配打分：名字前缀 > 名字包含 > 路径包含；同分短路径优先，再按最近修改。 */
export function filterMentionEntries(
  entries: readonly MentionEntry[],
  query: string,
  limit = MENTION_SUGGESTION_LIMIT,
): MentionEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [...entries]
      .sort(
        (a, b) =>
          (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0) ||
          a.relPath.localeCompare(b.relPath),
      )
      .slice(0, limit);
  }
  const scored: { entry: MentionEntry; score: number }[] = [];
  for (const entry of entries) {
    const name = entry.name.toLowerCase();
    const path = entry.relPath.toLowerCase();
    let score: number;
    if (name.startsWith(q)) score = 0;
    else if (name.includes(q)) score = 1;
    else if (path.includes(q)) score = 2;
    else continue;
    scored.push({ entry, score });
  }
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.entry.relPath.length - b.entry.relPath.length ||
      (b.entry.mtimeMs ?? 0) - (a.entry.mtimeMs ?? 0) ||
      a.entry.relPath.localeCompare(b.entry.relPath),
  );
  return scored.slice(0, limit).map((s) => s.entry);
}

/** 目录索引的抓取器（默认走 `/v1/agents/workspace`，测试注入 stub）。 */
export type WorkspaceLister = (path: string) => Promise<WorkspaceListResponse>;

function toMentionEntry(e: WorkspaceEntry): MentionEntry {
  return {
    relPath: e.rel_path || e.name,
    name: e.name,
    mtimeMs: typeof e.mtime === "number" ? e.mtime : null,
  };
}

/**
 * 抓一份有上限的工作目录文件索引。
 *
 * 逐层展开（根 → 一层 → 二层），同层并发；任一目录读失败就跳过它，不拖垮整份索引。
 * 只收文件：目录本身不是可引用对象（引用一个目录等于让 Agent 去猜）。
 */
export async function loadWorkspaceMentionIndex(
  list: WorkspaceLister,
  opts: { maxEntries?: number; maxDepth?: number } = {},
): Promise<MentionEntry[]> {
  const maxEntries = opts.maxEntries ?? MENTION_MAX_ENTRIES;
  const maxDepth = opts.maxDepth ?? MENTION_MAX_DEPTH;
  const files: MentionEntry[] = [];
  let pending: string[] = [""];

  for (let depth = 0; depth < maxDepth && pending.length > 0; depth += 1) {
    const listings = await Promise.all(
      pending.map((dir) =>
        list(dir).catch((): WorkspaceListResponse | null => null),
      ),
    );
    const nextDirs: string[] = [];
    for (const listing of listings) {
      if (!listing) continue;
      for (const entry of listing.entries) {
        if (files.length >= maxEntries) break;
        if (entry.is_dir) {
          if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
          if (nextDirs.length < MENTION_MAX_DIRS_PER_LEVEL) {
            nextDirs.push(entry.rel_path || entry.name);
          }
          continue;
        }
        files.push(toMentionEntry(entry));
      }
    }
    pending = nextDirs;
  }

  return files;
}
