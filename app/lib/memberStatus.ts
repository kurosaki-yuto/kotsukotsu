// メンバー画面: 振った仕事の様子を、人ごとに1つの区分にまとめる (2026-12-31 黒崎「それ振って誰がどんな感じか見れる画面が欲しい」)。
import { ballAsk, ballText, personKeys } from "./ball";

/** この日数、仕事のどれにも書き込みが無ければ「動きが無い」 */
export const QUIET_DAYS = 7;

export type StatusGroup = "waiting" | "due" | "quiet" | "moving" | "none";

/** 担当が付いた未完了のタスク1件。assignees = 担当の人数 */
export type AssignedRow = { member_id: string; id: string; name: string; deadline: string | null; current_state: string | null; assignees: number };
/** 会社の未完了のタスク全部の、親と最後の書き込み */
export type TreeRow = { id: string; parent_goal_id: string | null; moved_at: string };
export type HeldTask = {
  id: string; name: string;
  /** 期限までの日数。0 = 今日、負 = 過ぎた日数、null = 期限なし */
  dueIn: number | null;
  /** 最後の書き込みからの日数 */
  movedAgo: number;
  /** 画面を見ている人を待っているとき、頼まれている中身。書かれていなければ "" */
  waitsFor: string | null;
  /** 現状の「ボール:」の行 (次に動く人) */
  ball: string | null;
};
export type MemberStatus = { group: StatusGroup; movedAgo: number | null; tasks: HeldTask[] };

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400_000);

const byUrgency = (a: HeldTask, b: HeldTask) => (a.dueIn ?? Infinity) - (b.dueIn ?? Infinity) || a.movedAgo - b.movedAgo;

/** 上の親をたどる。壊れた木で回り続けないよう、同じ物には2度入らない */
function* above(id: string, tree: Map<string, TreeRow>): Generator<TreeRow> {
  const seen = new Set([id]);
  for (let p = tree.get(id)?.parent_goal_id; p && !seen.has(p); p = tree.get(p)?.parent_goal_id) {
    seen.add(p);
    const row = tree.get(p);
    if (row) yield row;
  }
}

/** boxes = 未完了の子を持つタスク (箱)。最後の動きは、下のどこかが動けば上の箱も動いたことにする */
export function readTree(rows: TreeRow[]): { tree: Map<string, TreeRow>; movedAt: Map<string, string>; boxes: Set<string | null> } {
  const tree = new Map(rows.map((r) => [r.id, r]));
  const movedAt = new Map(rows.map((r) => [r.id, r.moved_at]));
  for (const r of rows) for (const a of above(r.id, tree)) if (r.moved_at > movedAt.get(a.id)!) movedAt.set(a.id, r.moved_at);
  return { tree, movedAt, boxes: new Set(rows.map((r) => r.parent_goal_id)) };
}

/**
 * 1人分の担当を区分と並びにする。tasks の先頭が、その区分になった理由の仕事。
 * 数えるのは一番下のタスクと、担当がその人だけの箱。箱の下に本人の別の担当があれば、手を動かす下の方だけにする。
 * 何人かで担当している箱 (会社の大きな目標など) は、書いてある待ちや期限がその人の物とは限らないので数えない。
 * ほかに何も持っていない人は「仕事なし」に見えないよう、その箱を出す。
 * 担当と木は別々に読むので、間に完了・追加されたものは木に無い。それは数えない。
 */
export function memberStatus(rows: AssignedRow[], { tree, movedAt, boxes }: ReturnType<typeof readTree>, viewerName: string, today: string, dayOf: (iso: string) => string): MemberStatus {
  const covered = new Set(rows.flatMap((r) => [...above(r.id, tree)].map((a) => a.id)));
  const keys = personKeys(viewerName);
  const held = rows.filter((r) => tree.has(r.id) && !covered.has(r.id));
  const own = held.filter((r) => !boxes.has(r.id) || r.assignees === 1);
  const tasks = (own.length ? own : held).map((r): HeldTask => {
    const ball = ballText(r.current_state);
    return {
      id: r.id, name: r.name, ball,
      dueIn: r.deadline ? daysBetween(today, r.deadline.slice(0, 10)) : null,
      movedAgo: Math.max(0, daysBetween(dayOf(movedAt.get(r.id)!), today)),
      waitsFor: ball && ballAsk(ball, keys),
    };
  });
  if (!tasks.length) return { group: "none", movedAgo: null, tasks };

  const movedAgo = Math.min(...tasks.map((t) => t.movedAgo));
  const isWaiting = (t: HeldTask) => t.waitsFor !== null;
  const isDue = (t: HeldTask) => t.dueIn !== null && t.dueIn <= 0;
  const lead = (group: StatusGroup, first: (t: HeldTask) => boolean, order = byUrgency): MemberStatus => ({
    group, movedAgo,
    tasks: [...tasks.filter(first).sort(order), ...tasks.filter((t) => !first(t)).sort(byUrgency)],
  });
  // 待たせている人は、長く待たせている仕事から
  if (tasks.some(isWaiting)) return lead("waiting", isWaiting, (a, b) => b.movedAgo - a.movedAgo);
  // 今日が期限の物から。過ぎた物は、過ぎてからの日が浅い順
  if (tasks.some(isDue)) return lead("due", isDue, (a, b) => b.dueIn! - a.dueIn! || a.movedAgo - b.movedAgo);
  return lead(movedAgo >= QUIET_DAYS ? "quiet" : "moving", () => true);
}

/** 管理者がメンバーを開いたときに見る、本人の記録 */
export type MemberProfile = { own_goal: string | null; available_time: string | null };
export type MemberWork = {
  /** 本人が完了にした仕事。新しい順に5件 */
  finished: { id: string; name: string; completed_at: string }[];
  finishedTotal: number;
  /** 担当に入っていて、本人以外が完了にしたか、誰が完了にしたかの記録が無いもの */
  closedByOthers: number;
  profile: MemberProfile;
};
