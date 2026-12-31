import "server-only";
import { all, first, nowIso, run } from "../db";
import { localDay, MOVED } from "../../shelve";
import { memberStatus, readTree, type AssignedRow, type MemberProfile, type MemberStatus, type MemberWork, type TreeRow } from "../../memberStatus";

// 管理者のメンバー画面だけが使う。会社の全タスクから数えるので、管理者以外には返さない (ルート側で止める)。

/** 見ている本人と AI を除く、メンバーごとの仕事の様子 */
export async function listMemberStatus(viewer: { email: string; name: string | null }, wsId: string): Promise<Record<string, MemberStatus>> {
  const email = viewer.email.toLowerCase().trim();
  const [members, rows, tree, ws] = await Promise.all([
    all<{ id: string; name: string; email: string | null }>("SELECT id, name, email FROM members WHERE workspace_id = ? AND is_ai = 0", wsId),
    all<AssignedRow>(
      `SELECT gm.member_id, p.id, p.name, p.deadline, p.current_state,
              (SELECT COUNT(*) FROM goal_members x WHERE x.goal_id = p.id) AS assignees
         FROM projects p CROSS JOIN goal_members gm ON gm.goal_id = p.id JOIN members m ON m.id = gm.member_id
        WHERE p.workspace_id = ?1 AND p.status = 'active' AND p.shelved_at IS NULL
          AND m.workspace_id = ?1 AND m.is_ai = 0 AND lower(coalesce(m.email, '')) != ?2`,
      wsId, email
    ),
    all<TreeRow>(`SELECT p.id, p.parent_goal_id, ${MOVED} AS moved_at FROM projects p WHERE p.workspace_id = ? AND p.status = 'active'`, wsId),
    first<{ tz: string }>("SELECT coalesce(nullif(trim(timezone), ''), 'Asia/Tokyo') AS tz FROM workspaces WHERE id = ?", wsId),
  ]);
  const tz = ws?.tz ?? "Asia/Tokyo";
  const dayOf = (iso: string) => localDay(new Date(iso), tz);
  const today = dayOf(nowIso());
  const isViewer = (m: { email: string | null }) => m.email?.toLowerCase().trim() === email;
  const goals = readTree(tree);
  const viewerName = members.find(isViewer)?.name || viewer.name || "";
  return Object.fromEntries(
    members.filter((m) => !isViewer(m)).map((m) => [m.id, memberStatus(rows.filter((r) => r.member_id === m.id), goals, viewerName, today, dayOf)])
  );
}

export async function getMemberWork(memberId: string, wsId: string): Promise<MemberWork | null> {
  const m = await first<{ email: string | null }>("SELECT email FROM members WHERE id = ? AND workspace_id = ?", memberId, wsId);
  if (!m) return null;
  const email = m.email?.toLowerCase().trim() ?? "";
  const [finished, count, others, profile] = await Promise.all([
    all<{ id: string; name: string; completed_at: string }>(
      "SELECT id, name, completed_at FROM projects WHERE workspace_id = ? AND status = 'done' AND completed_at IS NOT NULL AND completed_by = ? ORDER BY completed_at DESC LIMIT 5", wsId, email),
    first<{ c: number }>("SELECT COUNT(*) AS c FROM projects WHERE workspace_id = ? AND status = 'done' AND completed_at IS NOT NULL AND completed_by = ?", wsId, email),
    first<{ c: number }>(
      `SELECT COUNT(*) AS c FROM goal_members gm JOIN projects p ON p.id = gm.goal_id
        WHERE gm.member_id = ? AND p.workspace_id = ? AND p.status = 'done' AND (p.completed_by IS NULL OR p.completed_by != ?)`, memberId, wsId, email),
    first<MemberProfile>("SELECT own_goal, available_time FROM member_profiles WHERE member_id = ? AND workspace_id = ?", memberId, wsId),
  ]);
  return { finished, finishedTotal: count?.c ?? 0, closedByOthers: others?.c ?? 0, profile: profile ?? { own_goal: null, available_time: null } };
}

export const PROFILE_TEXT_MAX = 500;
/** 渡した欄だけを書く。メンバーがこの会社にいなければ false */
export async function saveMemberProfile(memberId: string, wsId: string, patch: Partial<MemberProfile>): Promise<boolean> {
  if (!(await first("SELECT 1 AS ok FROM members WHERE id = ? AND workspace_id = ?", memberId, wsId))) return false;
  const now = nowIso();
  await run("INSERT OR IGNORE INTO member_profiles (member_id, workspace_id, updated_at) VALUES (?, ?, ?)", memberId, wsId, now);
  for (const col of ["own_goal", "available_time"] as const) {
    if (col in patch) await run(`UPDATE member_profiles SET ${col} = ?, updated_at = ? WHERE member_id = ? AND workspace_id = ?`, patch[col] ?? null, now, memberId, wsId);
  }
  return true;
}
