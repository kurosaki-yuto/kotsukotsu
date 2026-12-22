import "server-only";
import { all, first, run, uid } from "./db";
import { SESSION_COOKIE, readCookie, crossOriginWrite, type SessionUser } from "./auth";
import { acceptInvite, canEditGoal, type InviteRow } from "./queries";
import { json } from "./db";

// A request's active workspace context: who the caller is, which workspace they
// are currently viewing, their role *in that workspace* (admin / member), and an
// optional goal scope. scopeGoalId !== null means the member is confined to that
// goal's subtree — they can neither see nor touch anything else.
export type WorkspaceCtx = { user: SessionUser; workspaceId: string; role: string; scopeGoalId: string | null };

// Resolve the caller's user + active workspace, verifying membership. If the
// session's active workspace is stale (user removed, deleted), fall back to the
// user's earliest workspace and persist it. Returns null when unauthenticated or
// the user belongs to no workspace.
export async function requireWorkspace(req: Request): Promise<WorkspaceCtx | null> {
  if (crossOriginWrite(req)) return null; // CSRF (auth.ts crossOriginWrite)
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  // Single round-trip: session + user + active-workspace membership in one query
  // (was 3 sequential D1 queries — the dominant per-request latency).
  const row = await first<{
    user_id: string; expires_at: string; active_workspace_id: string;
    email: string; name: string | null; grole: string;
    ws_role: string | null; scope_goal_id: string | null;
  }>(
    `SELECT s.user_id, s.expires_at, s.active_workspace_id,
            u.email, u.name, u.role AS grole,
            wm.role AS ws_role, wm.scope_goal_id
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN workspace_members wm
         ON wm.workspace_id = s.active_workspace_id AND wm.user_id = s.user_id
      WHERE s.token = ?`,
    token
  );
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await run("DELETE FROM sessions WHERE token = ?", token);
    return null;
  }
  const user: SessionUser = { id: row.user_id, email: row.email, name: row.name, role: row.grole };

  let wsId = row.active_workspace_id;
  let wsRole = row.ws_role;
  let scope = row.scope_goal_id;
  if (wsRole == null) {
    // active workspace membership is stale/missing → fall back to earliest membership
    const fb = await first<{ workspace_id: string; role: string; scope_goal_id: string | null }>(
      "SELECT workspace_id, role, scope_goal_id FROM workspace_members WHERE user_id = ? ORDER BY joined_at ASC LIMIT 1",
      user.id
    );
    if (!fb) return null;
    wsId = fb.workspace_id; wsRole = fb.role; scope = fb.scope_goal_id;
    await run("UPDATE sessions SET active_workspace_id = ? WHERE token = ?", wsId, token);
  }
  return { user, workspaceId: wsId, role: wsRole, scopeGoalId: scope ?? null };
}

// 見える範囲の根。null = ワークスペース全体 (管理者)。招待で範囲が決まっている人はその1つ、
// それ以外のメンバーは担当 (goal_members) のゴール。担当が無ければ [] (何も見えない)。
// mcp-worker/src/lib.ts の scopeRoots と同じ決まり。画面のツリー (tree.ts pruneToAssigned) も
// 同じ範囲しか出さないが、ツリーを絞るだけでは URL 直打ちやパンくずで上のゴールの中身が
// 読めてしまう (2026-11-03 黒崎報告) ので、サーバー側の門もここで揃える。
export async function viewRoots(ctx: WorkspaceCtx): Promise<string[] | null> {
  if (ctx.role === "admin") return null;
  if (ctx.scopeGoalId) return [ctx.scopeGoalId];
  const rows = await all<{ goal_id: string }>(
    `SELECT gm.goal_id FROM goal_members gm JOIN members m ON m.id = gm.member_id
      WHERE m.workspace_id = ? AND m.email = ?`,
    ctx.workspaceId, ctx.user.email.toLowerCase().trim()
  );
  return rows.map((r) => r.goal_id);
}

// この人に `goalId` が見えるか: 見える根のどれか、またはその下。自分で作ったゴールも見える
// (作った人は担当に付くのが普通だが、付け替えで外れても自分の作ったものは読める)。
export async function goalVisible(ctx: WorkspaceCtx, goalId: string): Promise<boolean> {
  const roots = await viewRoots(ctx);
  // 管理者は全部見えるが、それは自分のワークスペースの中だけ
  if (roots === null) return !!(await first("SELECT 1 AS ok FROM projects WHERE id = ? AND workspace_id = ?", goalId, ctx.workspaceId));
  let cur: string | null = goalId;
  let guard = 0;
  while (cur && guard++ < 50) {
    if (roots.includes(cur)) return true;
    const r: { parent_goal_id: string | null; created_by: string | null } | null = await first(
      "SELECT parent_goal_id, created_by FROM projects WHERE id = ? AND workspace_id = ?",
      cur, ctx.workspaceId
    );
    if (!r) return false;
    if (r.created_by && r.created_by === ctx.user.id) return true;
    cur = r.parent_goal_id;
  }
  return false;
}

// パンくず用。[root ... self] の鎖のうち、見える根より上の親は「名前だけ・閲覧のみ」(context: true)
// にして返す (2026-12-04 黒崎「振ったタスクが何に紐づいてるか階層で見せて、上は編集させない」)。
// 上の親の中身 (完了の基準・現状・兄弟・チャット) は goalVisible で今までどおり 404。
export async function trimAncestors<T extends { id: string; name: string }>(
  ctx: WorkspaceCtx, chain: T[]
): Promise<(T | { id: string; name: string; context: true })[]> {
  const roots = await viewRoots(ctx);
  if (roots === null) return chain;
  let at = chain.findIndex((g) => roots.includes(g.id));
  if (at < 0) at = chain.length - 1; // 自分で作ったので見える (根の下ではない) ゴール
  return chain.map((g, i) => (i < at ? { id: g.id, name: g.name, context: true as const } : g));
}

// 見える根の上にある親の鎖 (名前だけ・閲覧のみ)。トップのツリーで「何に紐づいているか」を
// 見せるためだけに使う。兄弟や親の中身は返さない。根そのものと根の下は含めない。
export async function ancestorContext(ctx: WorkspaceCtx, roots: string[]) {
  if (roots.length === 0) return [];
  const rows = await all<{ id: string; name: string; parent_goal_id: string | null; order_idx: number; created_at: string; status: string }>(
    `WITH RECURSIVE up(id, depth) AS (
       SELECT p.parent_goal_id, 1 FROM projects p, json_each(?) j
        WHERE p.id = j.value AND p.workspace_id = ? AND p.parent_goal_id IS NOT NULL
       UNION
       SELECT p.parent_goal_id, up.depth + 1 FROM up JOIN projects p ON p.id = up.id
        WHERE p.workspace_id = ? AND p.parent_goal_id IS NOT NULL AND up.depth < 30
     )
     SELECT id, name, parent_goal_id, order_idx, created_at, status FROM projects
      WHERE workspace_id = ? AND status != 'archived' AND id IN (SELECT id FROM up)`,
    JSON.stringify(roots), ctx.workspaceId, ctx.workspaceId, ctx.workspaceId
  );
  return rows.map((r) => ({
    ...r,
    emoji: null, deadline: null, owner: null, archived_at: null, created_by: null,
    workspace_id: ctx.workspaceId, started_at: null, started_by_name: null, started_via: null,
    context: true as const,
  }));
}

// Is `goalId` within the caller's scope? A null scope = the whole workspace.
// Otherwise the goal must BE the scope goal or a descendant of it.
export async function goalInScope(wsId: string, goalId: string, scopeGoalId: string | null): Promise<boolean> {
  if (!scopeGoalId) return true;
  let cur: string | null = goalId;
  let guard = 0;
  while (cur && guard++ < 50) {
    if (cur === scopeGoalId) return true;
    const r: { parent_goal_id: string | null } | null = await first(
      "SELECT parent_goal_id FROM projects WHERE id = ? AND workspace_id = ?",
      cur, wsId
    );
    if (!r) return false;
    cur = r.parent_goal_id;
  }
  return false;
}

// Workspaces the user belongs to (powers the logo switcher).
export async function listUserWorkspaces(userId: string) {
  return all<{ id: string; name: string; role: string; logo_url: string | null }>(
    `SELECT w.id, w.name, w.logo_url, wm.role
       FROM workspaces w
       JOIN workspace_members wm ON wm.workspace_id = w.id
      WHERE wm.user_id = ?
      ORDER BY w.created_at ASC`,
    userId
  );
}

// Point this session at a different workspace (verifies membership first).
export async function switchWorkspace(token: string, userId: string, workspaceId: string): Promise<boolean> {
  const m = await first("SELECT 1 AS ok FROM workspace_members WHERE workspace_id = ? AND user_id = ?", workspaceId, userId);
  if (!m) return false;
  await run("UPDATE sessions SET active_workspace_id = ? WHERE token = ?", workspaceId, token);
  return true;
}

// Add a user to a workspace (idempotent). role normalized to admin/member.
// scopeGoalId confines the member to one goal subtree (null = full access).
export async function enrollUser(workspaceId: string, userId: string, role = "member", scopeGoalId: string | null = null): Promise<void> {
  await run(
    "INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, scope_goal_id) VALUES (?,?,?,?)",
    workspaceId, userId, role === "admin" ? "admin" : "member", scopeGoalId
  );
}

// Accept an invite on behalf of a user (new or existing): join the workspace,
// seed the roster member (reusing one that already carries their email), grant
// scoped-goal edit, and consume the token. Idempotent for repeat joins.
// A goal-scoped invite always joins as a plain member confined to that goal's
// subtree; a plain invite uses the invite's role with full access.
// An email-bound invite may only be redeemed by that address.
export function inviteEmailMatches(invite: InviteRow, userEmail: string): boolean {
  if (!invite.email) return true;
  return invite.email.trim().toLowerCase() === userEmail.trim().toLowerCase();
}

export async function joinViaInvite(invite: InviteRow, user: SessionUser): Promise<string> {
  const scopedGoal = invite.goal_id ?? null;
  const joinRole = scopedGoal ? "member" : invite.role === "admin" ? "admin" : "member";
  await enrollUser(invite.workspace_id, user.id, joinRole, scopedGoal);
  const email = user.email.toLowerCase().trim();
  let member = await first<{ id: string }>(
    "SELECT id FROM members WHERE workspace_id = ? AND lower(email) = ?",
    invite.workspace_id, email
  );
  if (!member) {
    const memberId = uid();
    await run(
      "INSERT INTO members (id, name, role, email, workspace_id) VALUES (?,?,?,?,?)",
      memberId, user.name || user.email, joinRole === "admin" ? "Admin" : "None", email, invite.workspace_id
    );
    member = { id: memberId };
  }
  if (scopedGoal) {
    // grant edit on the scope goal → canEditGoal lets them edit it + subtree
    await run("INSERT OR IGNORE INTO goal_members (goal_id, member_id, can_edit) VALUES (?,?,1)", scopedGoal, member.id);
  }
  await acceptInvite(invite.token, user.id);
  return invite.workspace_id;
}

// Create a new workspace; the creator becomes its admin + a roster member. If a
// session token is given, the session switches to the new workspace.
export async function createWorkspace(user: SessionUser, name: string, token?: string): Promise<{ id: string }> {
  const id = uid();
  const nm = name.trim() || "新しいワークスペース";
  await run("INSERT INTO workspaces (id, name, created_by) VALUES (?,?,?)", id, nm, user.id);
  await run("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?,?, 'admin')", id, user.id);
  // seed the creator as a roster member of the new workspace ("you" is matched
  // per-viewer by email, so no is_you flag is set here).
  await run(
    "INSERT INTO members (id, name, role, email, workspace_id) VALUES (?,?,?,?,?)",
    uid(), user.name || user.email, "Admin", user.email.toLowerCase().trim(), id
  );
  if (token) await run("UPDATE sessions SET active_workspace_id = ? WHERE token = ?", id, token);
  return { id };
}

// ---- ルート共通の門番 ----
// 「スコープ内か (無ければ 404)」「編集できるか (無ければ 403)」をまとめて判定する。
// 使い方: const denied = await requireGoalEdit(ctx, goalId); if (denied) return denied;
export const editorOf = (ctx: WorkspaceCtx) => ({ id: ctx.user.id, email: ctx.user.email, role: ctx.role });
export async function requireGoalEdit(ctx: WorkspaceCtx, goalId: string): Promise<Response | null> {
  if (!(await goalVisible(ctx, goalId))) return json({ error: "not found" }, { status: 404 });
  if (!(await canEditGoal(editorOf(ctx), goalId, ctx.workspaceId))) return json({ error: "forbidden" }, { status: 403 });
  return null;
}
