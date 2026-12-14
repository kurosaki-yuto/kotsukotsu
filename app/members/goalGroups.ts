import type { GoalMember } from "../lib/addness";
import type { Goal } from "../lib/db";

type GoalGroup = { root: Goal; goals: Goal[] };
type MemberAssignments = { goals: Goal[]; groups: GoalGroup[]; pending: number };
export type Assignments = { tree: Goal[]; byMember: Map<string, MemberAssignments> };

function groupMemberGoals(active: Goal[], byId: Map<string, Goal>) {
  const assignedIds = new Set(active.map((g) => g.id));
  const groups = new Map<string, GoalGroup>();
  // 途中に担当外の階層があっても、上の担当に含まれる仕事は重ねて出さない。
  for (const goal of active) {
    let root = goal;
    const visited = new Set([goal.id]);
    while (root.parent_goal_id && !visited.has(root.parent_goal_id)) {
      const parent = byId.get(root.parent_goal_id);
      if (!parent) break;
      root = parent;
      visited.add(root.id);
      if (assignedIds.has(root.id)) break;
    }
    if (root.id !== goal.id && assignedIds.has(root.id)) continue;

    const group = groups.get(root.id);
    if (group) group.goals.push(goal);
    else groups.set(root.id, { root, goals: [goal] });
  }
  return [...groups.values()];
}

export function indexAssignments(tree: Goal[], members: Record<string, GoalMember[]>): Assignments {
  const byId = new Map(tree.map((g) => [g.id, g]));
  const byMember = new Map<string, MemberAssignments>();
  for (const goal of tree) {
    if (goal.context || goal.status === "archived") continue;
    for (const { id } of members[goal.id] ?? []) {
      const entry = byMember.get(id);
      if (entry) entry.goals.push(goal);
      else byMember.set(id, { goals: [goal], groups: [], pending: 0 });
    }
  }
  for (const entry of byMember.values()) {
    const active = entry.goals.filter((g) => g.status === "active");
    entry.pending = active.length;
    entry.groups = groupMemberGoals(active, byId);
  }
  return { tree, byMember };
}
