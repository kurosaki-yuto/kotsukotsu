import assert from "node:assert/strict";
import test from "node:test";
import { indexAssignments } from "../app/members/goalGroups.ts";

const goal = (id, parent_goal_id = null, status = "active") => ({ id, name: id, parent_goal_id, status });
const root = goal("営業");
const branch = goal("開拓", root.id);
const task = goal("連絡", branch.id);
const other = goal("採用");
const tree = [root, branch, task, other];

function groupMemberGoals(assigned, visible) {
  const rows = Object.fromEntries(assigned.map((g) => [g.id, [{ id: "A" }]]));
  return indexAssignments(visible, rows).byMember.get("A")?.groups ?? [];
}

test("祖先も担当なら、間に担当外の目標があっても配下を省く", () => {
  const groups = groupMemberGoals([task, root, root, other], tree);
  assert.deepEqual(groups, [{ root, goals: [root] }, { root: other, goals: [other] }]);
});

test("途中からの担当は大目標ごと。名前だけの親はリンク対象にしない", () => {
  const sibling = goal("紹介", root.id);
  const parent = { ...root, context: true };
  assert.deepEqual(groupMemberGoals([branch, task, sibling, root], [parent, branch, task, sibling]),
    [{ root: parent, goals: [branch, sibling] }]);
});

test("完了・アーカイブの担当を省き、未完了の担当まで隠さない", () => {
  const done = goal(branch.id, root.id, "done");
  const archived = goal("過去", root.id, "archived");
  assert.deepEqual(groupMemberGoals([task, done, archived], [root, done, task]), [{ root, goals: [task] }]);
  assert.deepEqual(groupMemberGoals([done, archived], [root, done, archived]), []);
});

test("親が取得範囲にない担当は単独で表示し、循環しても停止する", () => {
  const orphan = goal("単独", "範囲外");
  const loop = goal("自身", "自身");
  assert.deepEqual(groupMemberGoals([orphan, loop], [orphan, loop]),
    [{ root: orphan, goals: [orphan] }, { root: loop, goals: [loop] }]);
});

test("同名の人はIDで区別し、一覧と詳細の対象を閲覧可能な範囲に絞る", () => {
  const a = { id: "A", name: "同じ名前" };
  const b = { id: "B", name: "同じ名前" };
  const done = goal("完了分", other.id, "done");
  const result = indexAssignments([...tree, done], {
    [root.id]: [a], [task.id]: [a, b], [other.id]: [b], [done.id]: [a], "範囲外": [a, b],
  });
  assert.deepEqual(result.byMember.get("A"), { goals: [root, task, done], groups: [{ root, goals: [root] }], pending: 2 });
  assert.deepEqual(result.byMember.get("B"), {
    goals: [task, other], groups: [{ root, goals: [task] }, { root: other, goals: [other] }], pending: 2,
  });
});
