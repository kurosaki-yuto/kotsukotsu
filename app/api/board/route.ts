import { all, json } from "../../lib/server/db";
import { requireWorkspace, viewRoots, ancestorContext } from "../../lib/server/workspace";
import { listGoals, listGoalMembersAll } from "../../lib/server/queries";

// 開いているトップの一覧の取り直し。未完了と、この1日で終わったものだけを担当つきで返す
// (全件の /api/goals + /api/goal-members/batch は解凍後3MBあり、誰かが何か変えるたびに取り直すと重い)。
// 見える範囲は /api/goals?context=1 と同じ決まり。
// ?known= に前回の hash を渡して中身が同じなら 204 (何も送らない・画面も描き直さない)。
export async function GET(req: Request) {
  const ctx = await requireWorkspace(req);
  if (!ctx) return json({ error: "unauthorized" }, { status: 401 });
  const roots = await viewRoots(ctx);
  const [goals, byGoal, above] = await Promise.all([
    listGoals(ctx.workspaceId, roots, "recent") as Promise<{ id: string }[]>,
    listGoalMembersAll(ctx.workspaceId, roots, "recent"),
    roots === null ? Promise.resolve([]) : ancestorContext(ctx, roots),
  ]);
  const have = new Set(goals.map((g) => g.id));
  // above は「担当の上」を全部返すので、範囲の中の古い完了 (上の recent に入らない) も混ざる。
  // それを閲覧だけの行として返すと、手元の正しい行を上書きしてしまうので外す
  const extra = above.filter((a) => !have.has(a.id));
  if (extra.length && roots) {
    const inside = await all<{ id: string }>(
      `WITH RECURSIVE up(o, id, d) AS (
         SELECT value, value, 0 FROM json_each(?)
         UNION
         SELECT up.o, p.parent_goal_id, up.d + 1 FROM up CROSS JOIN projects p ON p.id = up.id
          WHERE p.workspace_id = ? AND p.parent_goal_id IS NOT NULL AND up.d < 30
       )
       SELECT DISTINCT o AS id FROM up WHERE id IN (SELECT value FROM json_each(?))`,
      JSON.stringify(extra.map((a) => a.id)), ctx.workspaceId, JSON.stringify(roots)
    );
    const skip = new Set(inside.map((r) => r.id));
    for (const a of extra) if (!skip.has(a.id)) goals.push(a);
  }
  const members: Record<string, unknown[]> = {};
  for (const [id, ms] of Object.entries(byGoal)) members[id] = ms.map((m) => ({ ...m, can_edit: !!m.can_edit, is_you: !!m.is_you }));

  // 誰の・どの会社の一覧か。別のタブで会社や利用者を切り替えたとき、画面側が前の控えと混ぜないための印
  const view = `${ctx.user.id}:${ctx.workspaceId}:${ctx.role}:${ctx.scopeGoalId ?? ""}`;
  const body = JSON.stringify({ view, goals, members });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  const hash = [...new Uint8Array(digest).slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const q = new URL(req.url).searchParams;
  // トップを開いた最初の1回だけ、「自分は誰か」と自分の担当も一緒に返す (画面の往復を1回で済ませる)
  if (q.get("boot")) {
    const { id, email, name } = ctx.user;
    return json({
      hash, view, goals, members,
      me: { user: { id, email, name, role: ctx.role }, scopeGoalId: ctx.scopeGoalId },
      mine: ctx.role !== "admin" && !ctx.scopeGoalId ? roots : null,
    });
  }
  if (q.get("known") === hash) return new Response(null, { status: 204 });
  return json({ hash, view, goals, members });
}
