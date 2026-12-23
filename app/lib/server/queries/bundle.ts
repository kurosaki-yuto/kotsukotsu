import "server-only";
import { listResources } from "./misc";
import { listMessages } from "./chat";
import { getGoal, getAncestors, listChildren } from "./goals";
import { listGoalMembers, listChildMembers } from "./goalMembers";
import { all } from "../db";
import { listSteps } from "./attention";

// ---------------- goal page bundle (one request per page transition) ----------------
// The goal detail page used to fire 2 requests per child (progress + assignees)
// on top of 6 base requests. This returns everything the page needs in one shot.
// 子の進捗と担当も親の id から引くので、全部を同時に問い合わせる (D1 への往復は1段)。
export async function goalBundle(id: string, wsId: string) {
  const [goal, ancestors, children, resources, comments, assignees, steps, progress, byChild] = await Promise.all([
    getGoal(id, wsId),
    getAncestors(id, wsId),
    listChildren(id, wsId),
    listResources(id, wsId),
    listMessages(id, wsId),
    listGoalMembers(id, wsId),
    listSteps(id, wsId),
    all<{ pid: string; done: number; total: number }>(
      `SELECT g.parent_goal_id AS pid,
              SUM(CASE WHEN g.status = 'done' THEN 1 ELSE 0 END) AS done,
              COUNT(*) AS total
         FROM projects c CROSS JOIN projects g ON g.parent_goal_id = c.id
        WHERE c.parent_goal_id = ? AND c.workspace_id = ? AND c.status != 'archived'
          AND g.status != 'archived' AND g.workspace_id = ?
        GROUP BY g.parent_goal_id`,
      id, wsId, wsId
    ),
    listChildMembers(id, wsId),
  ]);
  if (!goal) return null;
  const childProgress: Record<string, { done: number; total: number }> = {};
  const childAssignees: Record<string, unknown[]> = {};
  for (const c of children as { id: string }[]) { childProgress[c.id] = { done: 0, total: 0 }; childAssignees[c.id] = byChild[c.id] ?? []; }
  for (const r of progress) if (childProgress[r.pid]) childProgress[r.pid] = { done: r.done, total: r.total };
  return { goal, ancestors, children, resources, comments, assignees, childProgress, childAssignees, steps };
}
