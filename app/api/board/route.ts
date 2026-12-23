import { json } from "../../lib/server/db";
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
  for (const a of above) if (!have.has(a.id)) goals.push(a);
  const members: Record<string, unknown[]> = {};
  for (const [id, ms] of Object.entries(byGoal)) members[id] = ms.map((m) => ({ ...m, can_edit: !!m.can_edit, is_you: !!m.is_you }));

  const body = JSON.stringify({ goals, members });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  const hash = [...new Uint8Array(digest).slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (new URL(req.url).searchParams.get("known") === hash) return new Response(null, { status: 204 });
  return json({ hash, goals, members });
}
