/**
 * Account lookup for collaboration-desk invites (找人进协作桌).
 *
 * Exact username / id only — the server refuses prefix scanning. Nothing social
 * comes back: no relation, no online state, no "start a chat" affordance. There
 * is no chat layer; this exists so a folder owner can name a teammate.
 */

import { ApiError, api } from "@/services/api";

export interface PersonBrief {
  user_id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
}

interface UserSearchResponse {
  data: PersonBrief[];
  total: number;
}

export async function searchUsers(q: string): Promise<PersonBrief[]> {
  const res = await api.get<UserSearchResponse>(
    `/v1/users/search?q=${encodeURIComponent(q)}`,
  );
  return Array.isArray(res.data) ? res.data : [];
}

/** Human copy for a failed account lookup (folder invite). */
export function userSearchErrorMessage(
  err: unknown,
  fallback = "搜索失败，请重试",
): string {
  if (err instanceof ApiError) {
    if (err.status === 429) return "搜索太频繁，请稍后再试";
    if (err.status === 403) return "无权查找用户";
    if (err.status === 404) return "未找到用户（需精确用户名或 ID）";
  }
  return fallback;
}
